import { execFileSync, spawnSync } from "node:child_process"
import { randomBytes } from "node:crypto"
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs"
import { request } from "node:https"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { fileURLToPath } from "node:url"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import { Server } from "@modelcontextprotocol/sdk/server/index.js"
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js"
import { Brain } from "./brain.ts"
import { doorFrom, hashOf, proofOf } from "./door.ts"
import { STARTERS } from "./examples.ts"
import { Stop } from "./stop.ts"
import { startWeb } from "./web.ts"
import { zip } from "./zip.ts"

export const CLOUD_HELP = `Your second brain in your own Azure account, open to you alone.

  cloud plan     Show the account, what would be made in it and what it costs. Makes nothing.
  cloud make     Make it. Needs --subscription and --go. Safe to run again if it stops halfway.
  cloud check    Try to get in without permission, then save a note, find it and remove it.
  cloud update   Put this copy of the project on it. The notes stay. Needs --go.
  cloud key      Copy the key for AI tools, to paste into one. With --new --go, replace it.
  cloud mcp      Connect an AI tool on this computer. The tool starts this itself.

  --name <name>            Its address will be https://<name>.azurewebsites.net
  --region <region>        Where it lives, such as eastus2 or uksouth
  --subscription <id>      The Azure subscription that pays for it
  --go                     Do it, and not only say what would be done`

const PROJECT = fileURLToPath(new URL("..", import.meta.url)), HOURS = 730
export type Options = { name?: string; region?: string; subscription?: string; go?: boolean; new?: boolean }
/** What is known about the brain that was made. The key is in here, so only the owner may read the file. `mark` is on the group in Azure, to tell it from another with the same name. `next` is a new key that Azure may not have yet. */
type Made = { mark: string; next?: string; subscription: string; tenant: string; owner: string; group: string; name: string; region: string; key: string; clientId?: string; host?: string; unfinished?: true; unsure?: true; twins?: string[] }
/** What this needs from the computer, so that the tests can stand in for it. */
export type Tools = {
  az: (...args: string[]) => string
  fetch: typeof fetch
  /** Ask with the path exactly as it is given. `fetch` tidies /mcp/../ away before it is sent. */
  raw: (host: string, path: string, headers: Record<string, string>) => Promise<{ status: number; location: string }>
  say: (text: string) => void
  /** The file that remembers what was made. */
  memory: string
  /** Put the parts of the app that have to run in a folder. */
  pack: (folder: string) => void
  copy: (text: string) => boolean
  wait: (ms: number) => Promise<unknown>
  /** How long one question to the brain may take. A whole wait for it may take 24 times as long. */
  patience: number
}

const windows = process.platform === "win32"
/** Windows starts `az` and `npm` through its command line, which needs quotes round anything with a space. */
const run = (command: string, args: string[], cwd?: string) =>
  execFileSync(command, windows ? args.map(a => /^[\w./:=@\\-]+$/.test(a) ? a : `"${a.replaceAll('"', "")}"`) : args, { encoding: "utf8", shell: windows, cwd, maxBuffer: 50_000_000, stdio: ["ignore", "pipe", "pipe"] })

export function realTools(memory: string): Tools {
  return {
    az: (...args) => {
      try { return run("az", args).trim() } catch (e) {
        const { code, stderr = "" } = e as { code?: string; stderr?: string }
        if (code === "ENOENT" || windows && /not recognized/i.test(stderr)) throw new Stop("The Azure command line is not installed. Get it from https://aka.ms/installazurecli")
        if (/az login|AADSTS|refresh token/i.test(stderr)) throw new Stop("You are not signed in to Azure. Run: az login")
        if (/Insufficient privileges/i.test(stderr)) throw new Stop("Your organisation does not let you register an app, which the sign-in needs. Ask whoever runs its Microsoft accounts, or use an Azure account of your own.")
        throw new Stop(`Azure said no to "az ${args.slice(0, 3).join(" ")}": ${stderr.replace(/^WARNING.*$/gm, "").trim().slice(0, 1500)}`)
      }
    },
    fetch, memory, patience: 20_000, wait: ms => new Promise(done => setTimeout(done, ms)), say: text => console.log(text),
    raw: (host, path, headers) => new Promise((done, fail) => {
      const asked = request({ host, path, headers, timeout: 30_000 }, a => { a.resume(); done({ status: a.statusCode ?? 0, location: a.headers.location ?? "" }) })
      asked.on("timeout", () => asked.destroy(new Error("no answer in time"))).on("error", fail).end()
    }),
    pack: folder => {
      for (const part of ["src", "package.json", "package-lock.json", "LICENSE"]) cpSync(join(PROJECT, part), join(folder, part), { recursive: true })
      run("npm", ["ci", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund"], folder)
    },
    copy: text => (process.platform === "darwin" ? [["pbcopy"]] : windows ? [["clip"]] : [["wl-copy"], ["xclip", "-selection", "clipboard"]])
      .some(([command, ...args]) => spawnSync(command, args, { input: text }).status === 0),
  }
}

function remember(tools: Tools): Made | undefined {
  try { return JSON.parse(readFileSync(tools.memory, "utf8")) as Made } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined
    throw new Stop(`This file cannot be read, so nothing has been done: ${tools.memory}`)
  }
}
function keep(tools: Tools, made: Made): void {
  mkdirSync(dirname(tools.memory), { recursive: true, mode: 0o700 })
  const half = `${tools.memory}.${randomBytes(4).toString("hex")}`
  try {
    writeFileSync(half, JSON.stringify({ ...made, unsure: undefined, twins: undefined }, null, 2) + "\n", { mode: 0o600 })
    renameSync(half, tools.memory)
  } finally { rmSync(half, { force: true }) }
}
const command = (m: { name: string; region: string; subscription: string }) => `node src/cli.ts cloud make --name ${m.name} --region ${m.region} --subscription ${m.subscription} --go`
/** The sign-in is not in the group, so it stays when the group is deleted. */
const signInToo = ({ clientId, unsure, twins }: Made) => (twins ? ` Then delete the app registrations with the IDs ${twins.join(" and ")}, because they still lead to the brain's address.`
  : clientId ? ` Then delete the app registration with the ID ${clientId}, because it still leads to the brain's address.` : "")
  + (unsure ? ` Then run cloud plan again, which names ${clientId ? "any other" : "an"} app registration that is left. Azure does not say just now whether there is one.` : "")
/** Setting up stops when it cannot tell which sign-in to use. */
const first = ({ clientId, twins }: Made) => twins && !clientId ? `under App registrations in the Azure portal, delete all but one of these: ${twins.join(", ")}. Then ` : ""
const carryOn = (made: Made) => `The group ${made.group} may be costing money already. To carry on, ${first(made)}run:\n  ${command(made)}\nTo stop instead, take a copy of any notes you have in it, then delete that group in the Azure portal, once you have seen that nothing else is in it.${signInToo(made)}`

/** The group in Azure, if there is one: "ours" when this computer made it. Nothing is changed or called ours by its name alone. */
function groupIs({ az }: Tools, group: string, subscription: string, mark?: string): "none" | "ours" | "other" {
  const on = ["--name", group, "-o", "json", "--subscription", subscription]
  if (az("group", "exists", ...on) === "false") return "none"
  return mark && (JSON.parse(az("group", "show", ...on)) as { tags?: Record<string, string> | null }).tags?.["second-brain"] === mark ? "ours" : "other"
}
const NOT_OURS = (tools: Tools, group: string, before?: Made) => new Stop(`There is a group called ${group} already, and this computer did not make it, so nothing has been changed. ${before ? `To make another brain, move this file somewhere safe and choose another --name: ${tools.memory}` : "Choose another --name."}`)

/** The brain opens for the person who started it, so nobody else can carry on with it. */
function sameOwner(tools: Tools, who: Account, before: Made): void {
  if (who.tenantId !== before.tenant || tools.az("ad", "signed-in-user", "show", "--query", "id", "-o", "tsv") !== before.owner) throw new Stop("This brain was started by somebody else, or with another account, and opens only for that one. Sign in with it first: az login")
}

function appIs({ az }: Tools, { group, name, mark, subscription }: Pick<Made, "group" | "name" | "mark" | "subscription">): "none" | "ours" | "other" {
  const app = (JSON.parse(az("webapp", "list", "--resource-group", group, "-o", "json", "--subscription", subscription)) as { name: string; tags?: Record<string, string> | null }[]).find(a => a.name.toLowerCase() === name.toLowerCase())
  return !app ? "none" : app.tags?.["second-brain"] === mark ? "ours" : "other"
}
const NOT_OUR_APP = (name: string) => new Stop(`The app ${name} in Azure is not the one that this computer made, so nothing has been changed.`)

/** Before anything is sent to a brain that was made earlier. */
function stillOurs(tools: Tools, made: Made): void {
  const found = groupIs(tools, made.group, made.subscription, made.mark)
  if (found === "none") throw new Stop(`The group ${made.group} is not in Azure any more, so nothing has been changed. To make the brain again, run:\n  ${command(made)}`)
  if (found === "other") throw NOT_OURS(tools, made.group, made)
  if (appIs(tools, made) !== "ours") throw NOT_OUR_APP(made.name)
}

/** Only one command at a time may change what is in Azure and in the file. The lock ends by itself if a program crashes. */
async function alone<T>(tools: Tools, work: () => Promise<T>): Promise<T> {
  mkdirSync(dirname(tools.memory), { recursive: true, mode: 0o700 })
  const lock = new DatabaseSync(`${tools.memory}.lock`)
  try {
    try { lock.exec("begin immediate") } catch { throw new Stop("Another command is changing your brain in the cloud. Wait until it has finished.") }
    return await work()
  } finally { lock.close() }
}

function ready(tools: Tools, changing = false): Made & { host: string } {
  const made = remember(tools)
  if (!made) throw new Stop("There is no brain in the cloud yet. Start with: cloud plan")
  if (!made.host) throw new Stop("Your brain in the cloud was started and is not finished. To see what there is of it, and how to carry on, run: cloud plan")
  if (made.next && !changing) throw new Stop("A change of the key did not finish, so it is not known which key works. Run this again: cloud key --new --go")
  return { ...made, host: made.host }
}

type Account = { id: string; name: string; tenantId: string; user: { name: string; type: string } }
/** The account in use, with the subscription that was named. Which one Azure's command line is set to is never changed. */
function account(tools: Tools, subscription?: string): Account {
  // Windows runs az through its command line, where some characters mean something else.
  if (subscription && !/^\w[\w .()-]{0,99}$/.test(subscription)) throw new Stop('--subscription has to be the ID of an Azure subscription. "az account list" shows yours.')
  const set = JSON.parse(tools.az("account", "show", "-o", "json")) as Account
  const found = !subscription || subscription === set.id ? set : JSON.parse(tools.az("account", "show", "--subscription", subscription, "-o", "json")) as Account
  // The sign-in is made in the organisation that the command line is set to, so the two have to be the same.
  if (found.tenantId !== set.tenantId || found.user.name !== set.user.name) throw new Stop(`${found.name} belongs to another organisation or account than the one in use. Change to it first: az account set --subscription ${found.id}`)
  const [major, minor] = (JSON.parse(tools.az("version", "-o", "json")) as Record<string, string>)["azure-cli"].split(".").map(Number)
  if (major < 2 || major === 2 && minor < 56) throw new Stop("The Azure command line is too old. Run: az upgrade")
  if (found.user.type !== "user") throw new Stop("Azure is signed in as a program, not a person. Run az login, because the brain opens only for the person who makes it.")
  return found
}

/** Today's price for a month, from Azure's public price list. Undefined when it does not answer. */
async function price(tools: Tools, region: string): Promise<{ hour: number; month: number } | undefined> {
  const filter = `serviceName eq 'Azure App Service' and armRegionName eq '${region}' and skuName eq 'B1' and type eq 'Consumption' and productName eq 'Azure App Service Basic Plan - Linux'`
  try {
    const { Items } = await (await tools.fetch(`https://prices.azure.com/api/retail/prices?$filter=${encodeURIComponent(filter)}`, { signal: AbortSignal.timeout(tools.patience) })).json() as { Items: { retailPrice: number; unitOfMeasure: string }[] }
    const [item] = Items
    return item?.unitOfMeasure === "1 Hour" && item.retailPrice > 0 ? { hour: item.retailPrice, month: item.retailPrice * HOURS } : undefined
  } catch { return undefined }
}

/** The end of it is different each time, so two computers can never make the same one. */
const groupOf = (name: string, mark: string) => `second-brain-${name}-${mark.slice(0, 6)}`
function wanted(tools: Tools, options: Options, before: Made | undefined, subscription: string): { name: string; region: string } {
  if (before && before.subscription !== subscription) throw new Stop(`Your brain was started in another subscription. Leave out --subscription, or give that one: ${before.subscription}`)
  const name = options.name ?? before?.name ?? `brain-${randomBytes(4).toString("hex")}`, region = options.region ?? before?.region ?? ""
  if (!/^[a-z][a-z0-9-]{1,38}[a-z0-9]$/.test(name)) throw new Stop("The name has to be 3 to 40 small letters, numbers and dashes, and start with a letter.")
  if (!region) throw new Stop("Say where it should live with --region, such as eastus2, uksouth, westeurope or australiaeast.")
  if (!/^[a-z0-9]{3,30}$/.test(region)) throw new Stop("That is not the short name of a region, such as eastus2 or uksouth.")
  if (before && (before.name !== name)) throw new Stop(`You have started one already, called ${before.name} in ${before.region}. To make another, first move this file somewhere safe, because it holds the key: ${tools.memory}${before.host ? "" : `\nThat one was not finished. To see what there is of it, run: cloud plan`}`)
  return { name, region }
}

/** Whether nobody in Azure has this address yet. */
function isFree({ az }: Tools, name: string, subscription: string): boolean {
  return written({ name, type: "Microsoft.Web/sites" }, file => (JSON.parse(az("rest", "--method", "post", "--url", `https://management.azure.com/subscriptions/${subscription}/providers/Microsoft.Web/checknameavailability?api-version=2024-04-01`, "--body", `@${file}`, "-o", "json")) as { nameAvailable: boolean }).nameAvailable)
}
/** Whether this subscription may not have the small web app in this region. Many may not in some regions. Asking makes nothing. */
function isFull({ az }: Tools, region: string, subscription: string): boolean {
  const group = `second-brain-look-${randomBytes(4).toString("hex")}`
  try {
    written({ $schema: schema("2018-05-01/subscriptionDeploymentTemplate"), contentVersion: "1.0.0.0", resources: [
      { type: "Microsoft.Resources/resourceGroups", apiVersion: "2024-03-01", name: group, location: region },
      { type: "Microsoft.Resources/deployments", apiVersion: "2024-03-01", name: "look", resourceGroup: group, dependsOn: [group], properties: { mode: "Incremental", template: { $schema: schema("2019-04-01/deploymentTemplate"), contentVersion: "1.0.0.0", resources: [
        { type: "Microsoft.Web/serverfarms", apiVersion: "2024-04-01", name: "look", location: region, kind: "linux", sku: { name: "B1" }, properties: { reserved: true } }] } } }] },
    file => az("deployment", "sub", "validate", "--location", region, "--template-file", file, "-o", "none", "--subscription", subscription))
    return false
  } catch (e) { return /OverQuota/i.test((e as Error).message) } // Anything else is said when it is made.
}
const FULL = (region: string, before?: Made, there = false, stuck = false) => {
  const stop = `${there ? ` Then delete the group ${before!.group} in the Azure portal, once you have seen that nothing else is in it.` : ""}${before ? signInToo(before) : ""}`
  return `Azure lets this subscription have none of the small web apps in ${region}. ${stuck ? `Ask for one there at https://aka.ms/azure-quota, or delete the group ${before!.group} in the Azure portal, once you have seen that nothing else is in it, and then choose another --region.` : "Choose another --region, or ask for one there at https://aka.ms/azure-quota"}${stop && `\nTo stop instead, ${stop.replace(" Then ", "")}`}`
}
/** What a group of ours holds already, as kind/name in small letters. It cannot move to another region. */
function partsOf({ az }: Tools, { group, name, mark, region: made, subscription }: Made, region: string): string[] {
  const all = (JSON.parse(az("resource", "list", "--resource-group", group, "-o", "json", "--subscription", subscription)) as { type: string; name: string; tags?: Record<string, string> | null }[]).map(p => ({ what: `${p.type}/${p.name}`.toLowerCase(), ours: p.tags?.["second-brain"] === mark }))
  // Setup would change one that somebody else put there under the same name.
  const other = all.find(p => !p.ours && [paid(name), `microsoft.managedidentity/userassignedidentities/${name}-identity`, `microsoft.web/sites/${name}`].includes(p.what))
  if (other) throw new Stop(`${other.what.split("/").at(-1)} in the group ${group} is not the one that this computer made, so nothing in Azure has been changed.`)
  const parts = all.map(p => p.what)
  if (parts.length && made !== region) throw new Stop(`Parts of this brain are in ${made} already, and Azure cannot move them. Leave out --region to carry on there.${parts.includes(`microsoft.web/sites/${name}`) ? " Your notes may be in it. To see how to move or stop it, run: cloud plan" : ` To use another, first delete the group ${group} in the Azure portal, once you have seen that nothing else is in it.`}`)
  return parts
}
/** The part that costs money, as infra/main.bicep calls it. */
const paid = (name: string) => `microsoft.web/serverfarms/${name}-plan`
const schema = (of: string) => `https://schema.management.azure.com/schemas/${of}.json#`
/** Hand something to a command in a file. Quotation marks do not survive the command line of Windows, and other people on this computer can see what a command was started with. */
function written<T>(what: unknown, use: (file: string) => T): T {
  const folder = mkdtempSync(join(tmpdir(), "second-brain-")), file = join(folder, "it.json")
  try { writeFileSync(file, JSON.stringify(what)); return use(file) } finally { rmSync(folder, { recursive: true, force: true }) }
}
const TAKEN = (name: string) => new Stop(`Somebody else has the address https://${name}.azurewebsites.net already. Choose another --name. Nothing has been made.`)
const LOST = (tools: Tools, made: Made, there: boolean) => `The app is gone, and somebody else has the address https://${made.name}.azurewebsites.net now.${there ? ` The group ${made.group} may still be costing money: to stop that, delete it in the Azure portal, once you have seen that nothing else is in it.` : ""}${signInToo(made)} To make another brain, move this file somewhere safe and choose another --name: ${tools.memory}`

/** Its home page says that a sign-in is from here. A name does not, because anything can have the same one. */
const homeOf = ({ name, mark }: Made) => `https://${name}.azurewebsites.net/#${mark}`
/** The sign-ins that were made for this brain. There should be one at most. */
const signInsOf = ({ az }: Tools, made: Made) => az("ad", "app", "list", "--show-mine", "--display-name", `Second brain (${made.name})`, "--query", `[?web.homePageUrl=='${homeOf(made)}'].appId`, "-o", "tsv").split(/\s+/).filter(Boolean)
const TWINS = (twins: string[]) => new Stop(`There are ${twins.length} sign-ins for this brain, and only one is needed. Under App registrations in the Azure portal, delete all but one of these: ${twins.join(", ")}`)
const gone = ({ az }: Tools, id: string) => az("ad", "app", "list", "--filter", `appId eq '${id}'`, "--query", "length(@)", "-o", "tsv") === "0"
/** The sign-in may have been deleted by hand, or made just before the connection was lost. When Azure does not say, what is known stays. */
function recall(tools: Tools, made: Made): void {
  const was = made.clientId
  delete made.unsure
  delete made.twins
  try {
    if (made.clientId && gone(tools, made.clientId)) delete made.clientId
    const all = [...new Set([made.clientId, ...signInsOf(tools, made)])].filter(id => id !== undefined)
    if (all.length > 1) made.twins = all
    else made.clientId = all[0]
  } catch { made.unsure = true }
  // An app that is there already does not use the one that was found.
  if (made.clientId !== was) made.unfinished = true
}

async function plan(tools: Tools, options: Options): Promise<void> {
  const { say } = tools, before = remember(tools), who = account(tools, options.subscription ?? before?.subscription), { name, region } = wanted(tools, options, before, who.id), cost = await price(tools, region)
  const found = before ? groupIs(tools, before.group, before.subscription, before.mark) : "none", there = found === "ours"
  if (found === "other") throw NOT_OURS(tools, before!.group, before)
  if (before) { sameOwner(tools, who, before); recall(tools, before) }
  const app = there ? appIs(tools, before!) : "none"
  if (app === "other") throw NOT_OUR_APP(name)
  const parts = there ? partsOf(tools, before!, region) : []
  let free: boolean | undefined = true
  // What costs money already is named even when Azure cannot say who has the address.
  if (app === "none") try { free = isFree(tools, name, who.id) } catch (e) { if (!before) throw e; free = undefined }
  if (free === false && !there) throw before ? new Stop(LOST(tools, before, false)) : TAKEN(name)
  const full = !parts.includes(paid(name)) && isFull(tools, region, who.id)
  if (full && !there) throw new Stop(FULL(region, before))
  if (!cost && !before) throw new Stop(`Azure gave no price for the smallest paid size in ${region}. Check the region's name, or your connection.`)
  say(`Signed in as   ${who.user.name}
Subscription   ${who.name} (${who.id})
Address        https://${name}.azurewebsites.net

${there ? "What it is made of, in the group" : "What would be made, in a group of its own called"} ${there ? before!.group : `${groupOf(name, "xxxxxx")} (the end is chosen then)`}:
  A web app on Azure's smallest paid size (B1), with automatic backups that go back 30 days
  An identity for the app, so that there is no password to keep
  A sign-in that lets in ${who.user.name} and nobody else

Cost           ${cost ? `$${cost.month.toFixed(2)} a month before tax, whether or not you use it. That is $${cost.hour} an hour, from
               Azure's price list today. It stops when you delete the group.` : `Azure's price list does not answer just now.${there ? " You pay until you delete the group." : ""}`}

${!there ? `${before ? "The group of this brain is not in Azure any more. To make the brain again" : "Nothing has been made. To make it"}, ${before ? first(before) : ""}run:\n  ${command({ name, region, subscription: who.id })}${free === undefined ? "\nAzure does not say just now whether the address is still free, so run cloud plan again first." : ""}${before && signInToo(before) ? `\nTo stop instead, ${signInToo(before).replace(" Then ", "")}` : ""}` : free === undefined ? `The app is not there, and Azure does not say whether its address is free. The group ${before!.group} may be costing money already. To stop that, delete it in the Azure portal, once you have seen that nothing else is in it.${signInToo(before!)} To carry on instead, run this again later.` : !free ? LOST(tools, before!, true) : before!.host && app === "ours" && before!.clientId && !before!.unfinished ? `You have this one already. To stop paying, take a copy of your notes, then delete the group ${before!.group} in the Azure portal, once you have seen that nothing else is in it.${signInToo(before!)}` : `${before!.host ? app === "ours" ? "The app is there, and its sign-in is not finished." : "The app is gone from this group." : "This one was started and is not finished."} ${full ? FULL(region, before, true, parts.length > 0) : carryOn({ ...before!, region })}`}`)
}

async function make(tools: Tools, options: Options): Promise<void> {
  const { az, say } = tools, before = remember(tools), kept = before?.clientId, who = account(tools, options.subscription ?? before?.subscription), { name, region } = wanted(tools, options, before, who.id)
  if (!options.go) return plan(tools, options)
  if (options.subscription !== who.id) throw new Stop(`Say which subscription pays, with --subscription. This is ${who.name} (${who.id}), and "az account list" shows the others.`)
  const mark = before?.mark ?? randomBytes(8).toString("hex"), old = before?.group ?? groupOf(name, mark), on = ["--subscription", who.id]
  const found = groupIs(tools, old, who.id, before?.mark)
  if (found === "other") throw NOT_OURS(tools, old, before)
  // One that has to be made again gets a name that nobody has seen.
  const group = before && found === "none" ? groupOf(name, randomBytes(4).toString("hex")) : old
  if (before) { sameOwner(tools, who, before); recall(tools, before) }
  if (before?.twins && !before.clientId) throw TWINS(before.twins)
  const app = found === "ours" ? appIs(tools, before!) : "none"
  if (app === "other") throw NOT_OUR_APP(name)
  const parts = found === "ours" ? partsOf(tools, before!, region) : [], more = !parts.includes(paid(name))
  if (app === "none" && !isFree(tools, name, who.id)) throw before ? new Stop(LOST(tools, before, found === "ours")) : TAKEN(name)
  if (more && isFull(tools, region, who.id)) throw new Stop(FULL(region, before, found === "ours", parts.length > 0))
  let full = false
  const made: Made = before ? { ...before, group, region } : { mark, subscription: who.id, tenant: who.tenantId, owner: az("ad", "signed-in-user", "show", "--query", "id", "-o", "tsv"), group, name, region, key: randomBytes(32).toString("base64url") }
  if (made.host && app === "none") {
    // The app was deleted. While it was gone somebody else could have had its address, and been sent the key.
    made.key = randomBytes(32).toString("base64url")
    delete made.next
    delete made.host
    say("This brain gets a new key. An AI tool that was given the old one by hand needs it: cloud key")
  }
  // A change of the key that did not finish is finished here. Until Azure has said yes, both are kept.
  const key = made.next ?? made.key
  keep(tools, made)

  try {
    say("1 of 5  Making the group")
    for (const provider of ["Microsoft.Web", "Microsoft.ManagedIdentity"])
      if (az("provider", "show", "--namespace", provider, "--query", "registrationState", "-o", "tsv", ...on) !== "Registered") az("provider", "register", "--namespace", provider, "--wait", ...on)
    // Azure answers this only once the account is ready.
    if (more && isFull(tools, region, who.id)) full = true
    if (full) throw new Stop("no room")
    // Getting the account ready can take minutes, so look again.
    const still = groupIs(tools, group, who.id)
    if (found === "ours" && still === "none") throw new Stop("The group was deleted a moment ago. Run the same command again to make a new one.")
    if (found === "none" && still === "none") az("group", "create", "--name", group, "--location", region, "--tags", `second-brain=${made.mark}`, "-o", "none", ...on)
    if (groupIs(tools, group, who.id, made.mark) !== "ours") throw NOT_OURS(tools, group, made)

    say("2 of 5  Making the sign-in")
    // It may have been deleted by hand, or made just before the connection was lost.
    if (made.clientId && gone(tools, made.clientId)) delete made.clientId
    // An app that is there already goes on using the old one until the end.
    if (!made.clientId || made.clientId !== kept) { made.unfinished = true; keep(tools, made) }
    if (!made.clientId) {
      const known = signInsOf(tools, made)
      if (known.length > 1) throw TWINS(known)
      made.clientId = known[0] ?? az("ad", "app", "create", "--display-name", `Second brain (${name})`, "--web-home-page-url", homeOf(made), "--sign-in-audience", "AzureADMyOrg", "--enable-id-token-issuance", "true", "--query", "appId", "-o", "tsv")
      keep(tools, made)
    }
    if (az("ad", "sp", "list", "--filter", `appId eq '${made.clientId}'`, "--query", "length(@)", "-o", "tsv") === "0") az("ad", "sp", "create", "--id", made.clientId, "-o", "none")

    say("3 of 5  Making the web app. This takes a few minutes")
    const from = (file: string) => ["--resource-group", group, "--template-file", join(PROJECT, "infra", "main.bicep"), "--parameters", `@${file}`, `name=${name}`, `location=${region}`, `clientId=${made.clientId}`, `ownerId=${made.owner}`, `mark=${made.mark}`,
      `timeZone=${Intl.DateTimeFormat().resolvedOptions().timeZone}`, `language=${Intl.DateTimeFormat().resolvedOptions().locale.replace("-", "_").replace(/^(\w+)$/, "$1_US")}.UTF-8`, ...on]
    const out = written({ $schema: schema("2019-04-01/deploymentParameters"), contentVersion: "1.0.0.0", parameters: { keyHash: { value: hashOf(key) } } }, file => {
      az("deployment", "group", "validate", ...from(file), "-o", "none")
      if (groupIs(tools, group, who.id, mark) !== "ours") throw NOT_OURS(tools, group, made)
      if (appIs(tools, made) !== app) throw NOT_OUR_APP(name)
      partsOf(tools, made, region)
      return JSON.parse(az("deployment", "group", "create", "--name", "second-brain", ...from(file), "--query", "properties.outputs", "-o", "json")) as { host: { value: string }; identityPrincipalId: { value: string } }
    })
    made.key = key
    delete made.next
    keep(tools, made)
    az("ad", "app", "update", "--id", made.clientId, "--web-redirect-uris", `https://${out.host.value}/.auth/login/aad/callback`)
    // The app has a new identity when its group was deleted and made again.
    const trusted = az("ad", "app", "federated-credential", "list", "--id", made.clientId, "--query", "[?name=='second-brain'].subject", "-o", "tsv")
    if (trusted !== out.identityPrincipalId.value) {
      written({ name: "second-brain", issuer: `https://login.microsoftonline.com/${made.tenant}/v2.0`, subject: out.identityPrincipalId.value, audiences: ["api://AzureADTokenExchange"] },
        file => az("ad", "app", "federated-credential", ...trusted ? ["update", "--federated-credential-id", "second-brain"] : ["create"], "--id", made.clientId!, "--parameters", file, "-o", "none"))
    }

    say("4 of 5  Putting the brain on it")
    send(tools, made)
    made.host = out.host.value
    delete made.unfinished
    keep(tools, made)
  } catch (e) {
    recall(tools, made)
    let now = ""
    try {
      const group = groupIs(tools, made.group, who.id, mark)
      // Nobody is told to delete a group with something of somebody else in it: this stops when there is, and then nothing is said.
      if (group === "ours") partsOf(tools, made, region)
      now = group === "ours" && appIs(tools, made) === "other" ? "" : group
    } catch { /* Azure does not answer either, so nothing is said about it */ }
    if (full) throw new Stop(FULL(region, made, now === "ours", now === "ours" && parts.length > 0))
    throw new Stop(`${(e as Error).message}\n\n${now === "ours" ? carryOn(made) : now === "none" ? `Nothing that costs money has been made. To try again, ${first(made)}run the same command.${signInToo(made) ? ` To stop instead,${signInToo(made).replace(" Then", "")}` : ""}` : "To see what there is in Azure, run: cloud plan"}`)
  }

  say("5 of 5  Checking it from the outside")
  await check(tools)
  say(`\nOne thing is left, which only you can do. Open it, on this computer or your phone, and sign in as ${who.user.name}:\n  https://${made.host}/`)
}

/** Every file under a folder, with its path from there. */
function* files(folder: string, under = ""): Generator<string> {
  for (const e of readdirSync(join(folder, under), { withFileTypes: true })) {
    const path = under ? `${under}/${e.name}` : e.name
    if (e.isDirectory()) yield* files(folder, path)
    else if (e.isFile()) yield path
  }
}

/** Send the app. Its notes are in another folder there, which this does not touch. */
function send(tools: Tools, made: Made): void {
  const { az, pack } = tools
  const folder = mkdtempSync(join(tmpdir(), "second-brain-")), app = join(folder, "app"), file = join(folder, "app.zip")
  try {
    mkdirSync(app)
    pack(app)
    writeFileSync(file, zip([...files(app)].map(name => ({ name, bytes: readFileSync(join(app, name)), changed: statSync(join(app, name)).mtime }))))
    // Packing takes a while, so look again at what this is about to replace. Azure's own wait for the start can go on
    // long after the brain answers, and the check that follows waits for it anyway.
    stillOurs(tools, made)
    az("webapp", "deploy", "--resource-group", made.group, "--name", made.name, "--src-path", file, "--type", "zip", "--clean", "true", "--restart", "true", "--track-status", "false", "-o", "none", "--subscription", made.subscription)
  } finally { rmSync(folder, { recursive: true, force: true }) }
}

/** First try to get in without permission, in every way that should fail. Then use the key. */
export async function check(tools: Tools): Promise<void> {
  const made = ready(tools), base = `https://${made.host}`, forged = { "x-ms-client-principal-id": made.owner, "x-ms-client-principal-idp": "aad" }
  const until = Date.now() + tools.patience * 24, enough = (tries: number) => tries >= 40 || Date.now() > until
  const ask = async (path: string, init: RequestInit = {}, by = tools.fetch) => {
    for (let tries = 1; ; tries++) {
      try {
        const answer = await by(base + path, { redirect: "manual", signal: AbortSignal.timeout(tools.patience), ...init })
        // A new app needs a while to start, and says so with one of these.
        if (![502, 503, 504].includes(answer.status) || enough(tries)) return answer
      } catch (e) {
        // A stranger at the address does not turn into the brain by waiting.
        if (e instanceof Stop) throw e
        if (enough(tries)) throw new Stop(`NOT WORKING. ${base} does not answer: ${(e as Error).message}`)
      }
      await tools.wait(6000)
    }
  }
  const refused = (what: string, status: number, to: string) => {
    const signIn = status >= 300 && status < 400 && /^https:\/\/login\.(microsoftonline|windows)\.(com|net)\//.test(to)
    if (!signIn && ![400, 401, 403].includes(status)) throw new Stop(`NOT SAFE. ${what} was answered with ${status}, and should have been refused. Close it now with:\n  az webapp stop --resource-group ${made.group} --name ${made.name} --subscription ${made.subscription}`)
    if (signIn && URL.parse(to)?.searchParams.get("client_id") !== made.clientId) throw new Stop(`NOT WORKING. The sign-in leads to an app that is not yours. To put it right, run:\n  ${command(made)}`)
  }
  const shut = async (what: string, path: string, init?: RequestInit) => {
    const answer = await ask(path, init)
    refused(what, answer.status, answer.headers.get("location") ?? "")
  }
  const call = { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) }
  // A new app shows a page of Azure's own until it has started, and that says nothing about this one.
  for (let tries = 1; ; tries++) {
    const answer = await tools.fetch(`${base}/mcp`, { ...call, redirect: "manual", signal: AbortSignal.timeout(tools.patience) }).catch(() => undefined)
    if (answer?.headers.has("x-build")) break
    if (enough(tries)) throw new Stop(`NOT WORKING. ${answer ? `Something answers at ${base}, but it is not the brain` : `${base} does not answer`}. Its log is in the Azure portal, under Log stream.`)
    await tools.wait(6000)
  }
  for (const path of ["/", "/key", "/copy", "/note?id=Welcome.md", "/mcp/", "/MCP", "/mcp/key"]) {
    await shut(`${path} without signing in`, path)
    await shut(`${path} with a made-up sign-in`, path, { headers: forged })
  }
  // Azure leaves /mcp to the brain. An address that starts like it and leads elsewhere must not get by with a made-up name.
  for (const path of ["//", "/mcp/../", "/mcp/%2e%2e/", "/mcp/../note?id=Welcome.md", "/mcp;/../", "/./"]) for (const headers of [{}, forged]) {
    const { status, location } = await tools.raw(made.host, path, headers).catch(e => { throw new Stop(`NOT WORKING. ${base} does not answer: ${(e as Error).message}`) })
    refused(`The address ${path}`, status, location)
  }
  await shut("An AI tool without the key", "/mcp", call)
  await shut("An AI tool with a wrong key", "/mcp", { ...call, headers: { ...call.headers, authorization: `Bearer ${randomBytes(32).toString("base64url")}` } })
  await shut("An AI tool with a made-up sign-in", "/mcp", { ...call, headers: { ...call.headers, ...forged } })

  const word = `check${Date.now().toString(36)}`, send = keyed(tools, made), client = await connect(made.host, send)
  const use = async (name: string, args: Record<string, unknown>) => {
    const r = await client.callTool({ name, arguments: args }) as { isError?: boolean; content: { text: string }[] }
    if (r.isError) throw new Stop(`NOT WORKING. ${r.content[0]?.text}`)
    return JSON.parse(r.content[0].text)
  }
  let id = "", wrong: Error | undefined
  try {
    id = (await use("add_note", { title: `Setup ${word}`, text: `A note to test with: ${word}.` })).id
    if (!(await use("search_notes", { query: word }) as { id: string }[]).some(f => f.id === id)) throw new Stop("NOT WORKING. The note was saved, but search did not find it.")
    if (!(await use("read_note", { id })).text.includes(word)) throw new Stop("NOT WORKING. The note was saved, but not as it was written.")
  } catch (e) { wrong = e as Error }
  await client.close().catch(() => {})
  const gone = !id || await ask(`/mcp?tested=${encodeURIComponent(id)}`, { method: "POST" }, send).then(a => a.ok, () => false)
  const left = gone ? "" : `The test note could not be removed. Delete it on the web page: ${id}`
  if (wrong) throw new Stop(`${wrong.message.startsWith("NOT WORKING") ? "" : "NOT WORKING. "}${wrong.message}${left && `\n${left}`}`)
  if (left) throw new Stop(`Nearly. Everything works, but one thing is left. ${left}`)
  tools.say(`WORKING. Every try to get in without a sign-in or the key was refused. Saved a note, found it and read it back with the key, then removed it.\nAddress: ${base}/`)
}

/** Whether what answers at the address knows this key. An address can pass to somebody else, so ask before the key is sent there. */
async function knows(tools: Tools, host: string, key: string): Promise<"yes" | "no" | "no answer"> {
  const question = randomBytes(32).toString("base64url")
  try {
    const answer = await tools.fetch(`https://${host}/mcp?prove=${question}`, { method: "POST", redirect: "manual", signal: AbortSignal.timeout(tools.patience) })
    if (!answer.headers.has("x-build")) return "no answer"
    return await answer.text() === proofOf(hashOf(key), question) ? "yes" : "no"
  } catch { return "no answer" }
}

/** `fetch` with the key, for one brain. It asks for proof every time, because an AI tool can stay open for days. */
function keyed(tools: Tools, { host, key }: { host: string; key: string }): typeof fetch {
  return async (to, init) => {
    const known = await knows(tools, host, key)
    if (known === "no answer") throw new Error("not as the brain does, so the key was not sent")
    if (known === "no") throw new Stop("NOT WORKING. The key on this computer is not the one in Azure, so it was not sent. To put a new one in both, run: cloud key --new --go")
    const headers = new Headers(init?.headers)
    headers.set("authorization", `Bearer ${key}`)
    return tools.fetch(to, { ...init, headers, redirect: "manual" })
  }
}

async function connect(host: string, send: typeof fetch): Promise<Client> {
  const client = new Client({ name: "second-brain", version: "0.1.0" })
  await client.connect(new StreamableHTTPClientTransport(new URL(`https://${host}/mcp`), { fetch: send }))
    .catch(e => { throw e instanceof Stop ? e : new Stop(`NOT WORKING. https://${host} does not answer: ${(e as Error).message}`) })
  return client
}

/** An AI tool on this computer talks to this, and this talks to the cloud, so that the tool never holds the key. */
async function bridge(tools: Tools): Promise<void> {
  const made = ready(tools), client = await connect(made.host, keyed(tools, made))
  const server = new Server({ name: "second-brain", version: "0.1.0" }, { capabilities: { tools: {} }, instructions: client.getInstructions() })
  server.setRequestHandler(ListToolsRequestSchema, r => client.listTools(r.params))
  server.setRequestHandler(CallToolRequestSchema, async r => await client.callTool(r.params) as { content: [] })
  await server.connect(new StdioServerTransport())
}

async function key(tools: Tools, options: Options): Promise<void> {
  const made = ready(tools, options.new)
  if (options.new) {
    if (!options.go) throw new Stop("A new key stops the old one at once, in every AI tool that has it. To do it, add --go.")
    // Written down before Azure hears of it, so that whatever happens the key that works is in the file.
    stillOurs(tools, made)
    // One left from a change that did not finish may be the one that Azure has, so it is used again.
    const next = made.next ??= randomBytes(32).toString("base64url")
    keep(tools, made)
    written({ SECOND_BRAIN_KEY_HASH: hashOf(next) }, file => tools.az("webapp", "config", "appsettings", "set", "--resource-group", made.group, "--name", made.name, "--settings", `@${file}`, "-o", "none", "--subscription", made.subscription))
    made.key = next
    delete made.next
    keep(tools, made)
    // The brain starts again to take in the new key.
    const until = Date.now() + tools.patience * 24
    for (let tries = 1; ; tries++) {
      if (await knows(tools, made.host, next) === "yes") break
      if (tries === 40 || Date.now() > until) throw new Stop("Azure has the new key, but the brain does not take it yet. Give it a few minutes, then run: cloud check")
      await tools.wait(6000)
    }
    tools.say("The old key no longer works. Tools connected on this computer use the new one from their next start.")
  }
  else if (await knows(tools, made.host, made.key) !== "yes") throw new Stop(`https://${made.host} does not show that it is your brain, so the key was not copied. To see what is wrong, run: cloud check`)
  tools.say(`Address for the AI tool: https://${made.host}/mcp`)
  tools.say(tools.copy(made.key) ? "The key is on your clipboard. Paste it into the AI tool as a bearer token, and nowhere else: it opens your notes." : `The key could not be copied. It is in ${tools.memory}, after "key". It opens your notes, so do not show it to anybody.`)
}

/** What runs in Azure. */
async function serve(env: NodeJS.ProcessEnv): Promise<void> {
  let door
  try { door = doorFrom(env) } catch (e) { throw new Stop((e as Error).message) }
  const folder = env.SECOND_BRAIN_FOLDER ?? ""
  if (!folder) throw new Stop("SECOND_BRAIN_FOLDER is missing.")
  const isNew = !existsSync(folder)
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const brain = new Brain(folder, true)
  if (isNew) for (const note of STARTERS) brain.store.add(note)
  const { url } = await startWeb(brain, Number(env.PORT ?? 8080), { folder: "", door })
  console.log(`Your second brain is open at ${url}`)
}

export async function cloud(command: string, options: Options, tools: Tools): Promise<void> {
  switch (command) {
    // A brain that is being made just now must not be described from what was true a moment ago.
    case "plan": return alone(tools, () => plan(tools, options))
    case "make": return alone(tools, () => make(tools, options))
    case "check": return check(tools)
    case "key": return options.new && options.go ? alone(tools, () => key(tools, options)) : key(tools, options)
    case "mcp": return bridge(tools)
    case "serve": return serve(process.env)
    case "update": {
      const made = ready(tools)
      if (!options.go) throw new Stop(`This puts this copy of the project on https://${made.host}/, which restarts. The notes stay. To do it, add --go.`)
      account(tools, made.subscription)
      await alone(tools, async () => { stillOurs(tools, made); send(tools, made) })
      return check(tools)
    }
    case "help": return tools.say(CLOUD_HELP)
    default: throw new Stop(`That is not a command.\n\n${CLOUD_HELP}`)
  }
}
