import { DatabaseSync } from "node:sqlite"
import assert from "node:assert/strict"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, test } from "node:test"
import { fileURLToPath } from "node:url"
import { inflateRawSync } from "node:zlib"
import { spawnSync } from "node:child_process"
import { request } from "node:http"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import { Brain } from "../src/brain.ts"
import { type Tools, cloud } from "../src/cloud.ts"
import { doorFrom, hashOf, proofOf } from "../src/door.ts"
import { Stop } from "../src/stop.ts"
import { startWeb } from "../src/web.ts"
import { zip } from "../src/zip.ts"
import { DOOR, KEY, OTHER, OWNER, azure, portOf, through } from "./azure.ts"

const temp = () => mkdtempSync(join(tmpdir(), "brain-"))
const brain = new Brain(temp(), true), port = await portOf(), web = await startWeb(brain, port, { door: DOOR, folder: "" }), front = await azure(port)
after(() => { front.close(); return web.close() })
brain.store.add({ title: "Rent", text: "Due on the first" })
const cookie = (who: string) => ({ cookie: `who=${who}` })
const see = (path: string, init: RequestInit = {}) => fetch(front.base + path, { redirect: "manual", ...init })
const folder = /name="folder" value="(\w{16})"/.exec(await (await see("/new", { headers: cookie(OWNER) })).text())![1]
/** Past the sign-in and straight to the app, with the path exactly as it is given. */
const straight = (path: string, headers: Record<string, string | string[]> = {}, method = "GET") => new Promise<{ status: number; body: string }>((done, fail) => {
  request({ host: "127.0.0.1", port, path, method, headers: { host: DOOR.host, ...headers } }, r => { let body = ""; r.on("data", d => body += d).on("end", () => done({ status: r.statusCode!, body })) }).on("error", fail).end()
})
const list = { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" } as Record<string, string>, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) }

test("only the owner gets in, on every page", async () => {
  for (const path of ["/", "/key", "/copy", "/note?id=Rent.md", "/deleted", "/bring", "/app.js"]) {
    assert.equal((await see(path)).status, 302, path)
    const other = await see(path, { headers: cookie(OTHER) })
    assert.equal(other.status, 403, path)
    assert.doesNotMatch(await other.text(), /Rent/)
    assert.equal((await see(path, { headers: cookie(OWNER) })).status, 200, path)
  }
  // Somebody with two accounts needs a way to the other one.
  assert.match(await (await see("/", { headers: cookie(OTHER) })).text(), /viewport.*href="\/\.auth\/logout/s)
  const home = await see("/", { headers: cookie(OWNER) })
  assert.match(home.headers.get("strict-transport-security")!, /max-age/)
  assert.match(await home.text(), /In your own Azure account.*Sign out/s)
})

test("nobody gets in by saying who they are, even past the sign-in", async () => {
  assert.equal((await straight("/", { "x-ms-client-principal-id": OWNER })).status, 200, "this is how the owner gets there")
  assert.match((await straight("/", {})).body, /belongs to somebody else/)
  assert.equal((await see("/", { headers: { "x-ms-client-principal-id": OWNER } })).status, 302)
  assert.equal((await see("/", { headers: { ...cookie(OTHER), "x-ms-client-principal-id": OWNER } })).status, 403)
  // An address that makes no sense must not get past the question of who is asking.
  for (const path of ["//", "///", "//[", "http://[/mcp", "/\\"]) for (const host of [DOOR.host, "example.com"]) {
    const { status, body } = await straight(path, { host })
    assert.equal(status, 403, path)
    assert.doesNotMatch(body, /Rent|id="map"/, path)
  }
  for (const method of ["GET", "HEAD", "PUT", "POST", "DELETE"]) assert.doesNotMatch((await straight("/style.css", { "x-ms-client-principal-id": OTHER }, method)).body, /Rent|id="map"/, method)
  // Two of the same header arrive as one, with a comma.
  for (const two of [[OWNER, OTHER], [OTHER, OWNER], [OWNER, OWNER]]) assert.equal((await straight("/", { "x-ms-client-principal-id": two })).status, 403)
  assert.equal((await straight("/", { "x-ms-client-principal-id": OWNER, host: "example.com" })).status, 403)
})

test("the way in for AI tools opens only with the key", async () => {
  const ask = (headers: Record<string, string>, path = "/mcp", more: RequestInit = {}) => see(path, { ...list, ...more, headers: { ...list.headers, ...headers } })
  for (const headers of [{}, { authorization: "Bearer wrong" }, { authorization: "Bearer" }, { authorization: `Basic ${KEY}` }, { authorization: `Bearer ${DOOR.key}` }, { "x-ms-client-principal-id": OWNER }, cookie(OWNER)] as Record<string, string>[]) {
    const no = await ask(headers)
    assert.equal(no.status, 401, JSON.stringify(headers))
    assert.equal(no.headers.get("www-authenticate"), "Bearer")
  }
  const bearer = { authorization: `Bearer ${KEY}` }
  assert.equal((await ask(bearer)).status, 200)
  assert.equal((await ask({ "x-api-key": KEY })).status, 200)
  assert.equal((await ask({ ...bearer, origin: "https://example.com" })).status, 403)
  assert.equal((await see("/mcp", { headers: bearer })).status, 405)
  // The key opens that one address and no other.
  assert.equal((await see("/", { headers: bearer })).status, 302)
  for (const path of ["/mcp/", "/mcp/../", "/MCP", "/%6dcp", "//mcp", "/mcp%2f..%2f", "/mcp/key", "/mcpx"]) for (const method of ["GET", "POST"])
    assert.equal((await straight(path, bearer, method)).status, 403, path)
  // Azure may let these through as if they were /mcp. Nobody it did not name may be believed there.
  for (const path of ["/mcp/../", "/mcp/%2e%2e/", "/mcp/../note?id=Rent.md", "/MCP/../", "/mcp/x", "/mcp\\..\\", "/./"]) {
    const { status, body } = await straight(path, { "x-ms-client-principal-id": OWNER })
    assert.equal(status, 403, path)
    assert.doesNotMatch(body, /Rent/, path)
  }
})

test("somebody who may not come in cannot make the brain go through its notes", async () => {
  const { steady } = brain
  let looked = 0
  brain.steady = work => { looked++; return steady.call(brain, work) as ReturnType<typeof work> }
  try {
    assert.equal((await straight("/")).status, 403)
    assert.equal((await straight("/", { "x-ms-client-principal-id": OTHER })).status, 403)
    assert.equal((await straight("/", { host: "example.com" })).status, 403)
    assert.equal((await straight("/mcp", {}, "POST")).status, 401)
    assert.equal((await straight("/mcp", { origin: "https://example.com" }, "POST")).status, 403)
    // Nor can a form on another website, although the owner is signed in.
    assert.equal((await straight("/new", { "x-ms-client-principal-id": OWNER, origin: "https://example.com" }, "POST")).status, 403)
    assert.equal(looked, 0)
    assert.equal((await straight("/", { "x-ms-client-principal-id": OWNER })).status, 200)
    assert.ok(looked > 0)
  } finally { brain.steady = steady }
})

test("an AI tool that is somewhere else can use the notes, and cannot delete one", async () => {
  const client = new Client({ name: "test", version: "1" })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${front.base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${KEY}` } } }))
  const { tools } = await client.listTools()
  assert.deepEqual(tools.map(t => t.name).sort(), ["add_note", "read_note", "search_notes", "update_note"])
  // An AI tool asks its owner first about something that replaces what was there.
  assert.deepEqual(tools.filter(t => t.annotations?.destructiveHint).map(t => t.name), ["update_note"])
  const r = await client.callTool({ name: "add_note", arguments: { title: "From a phone", text: "Bread at 7" } }) as { content: { text: string }[] }
  const { id } = JSON.parse(r.content[0].text)
  assert.match(await (await see("/?q=bread", { headers: cookie(OWNER) })).text(), /From a phone/)
  // The clean-up after a check removes a note made to test with, and nothing else.
  assert.equal((await see(`/mcp?tested=${encodeURIComponent(id)}`, { method: "POST", headers: { authorization: `Bearer ${KEY}` } })).status, 403)
  assert.equal(brain.store.read(id).text, "Bread at 7")
  // Not one of the owner's own that only has such a title.
  const make = async (title: string, text: string) => JSON.parse((await client.callTool({ name: "add_note", arguments: { title, text } }) as { content: { text: string }[] }).content[0].text).id as string
  const mine = await make("Setup checkabcdef99", "The oven's own checklist"), back = await make("Setup checkabcdef88", "A note to test with: checkabcdef88.")
  await client.close()
  assert.equal((await see(`/mcp?tested=${encodeURIComponent(mine)}`, { method: "POST", headers: { authorization: `Bearer ${KEY}` } })).status, 403)
  // Nor one that the owner has since put back, although it is as it was made.
  brain.store.remove(back, brain.store.read(back).version)
  brain.store.restore(back, brain.store.history(back)[0], "")
  assert.equal((await see(`/mcp?tested=${encodeURIComponent(back)}`, { method: "POST", headers: { authorization: `Bearer ${KEY}` } })).status, 403)
  for (const id of [mine, back]) brain.store.discard(id, brain.store.read(id).version)
  rmSync(join(brain.store.folder, ".history", back), { recursive: true })
  // Not even when the key is used to make a note look like one.
  const word = "checkabcdef12", plain = brain.store.bring("Precious.md", Buffer.from("mine"))
  assert.equal(plain, "new")
  brain.store.update("Precious.md", `---\ntitle: Setup ${word}\n---\n\nA note to test with: ${word}.`, brain.store.read("Precious.md").version)
  assert.equal(brain.store.read("Precious.md").title, `Setup ${word}`)
  assert.equal((await see("/mcp?tested=Precious.md", { method: "POST", headers: { authorization: `Bearer ${KEY}` } })).status, 403)
  assert.ok(brain.store.read("Precious.md"))
})

test("a form from another website is refused, although the owner is signed in", async () => {
  const send = (origin?: string) => see("/new", { method: "POST", headers: { ...cookie(OWNER), ...origin ? { origin } : {} }, body: new URLSearchParams({ folder, title: "Sent", text: "x", tags: "" }) })
  assert.equal((await send("https://example.com")).status, 403)
  assert.equal((await send()).status, 403)
  assert.equal((await send(front.base)).status, 303)
  // Letters that take more room on the way are not counted twice.
  const post = (text: string) => see("/new", { method: "POST", headers: { ...cookie(OWNER), origin: front.base }, body: new URLSearchParams({ folder, title: "Long", text, tags: "" }) })
  assert.equal((await post("東".repeat(1_600_000))).status, 303)
  assert.equal((await post("a".repeat(5_000_001))).status, 413)
})

test("the brain does not open in Azure without a sign-in in front of it", () => {
  const good = { WEBSITE_AUTH_ENABLED: "True", WEBSITE_HOSTNAME: DOOR.host, SECOND_BRAIN_OWNER: OWNER, SECOND_BRAIN_KEY_HASH: DOOR.key }
  assert.deepEqual(doorFrom(good), DOOR)
  for (const bad of [{ WEBSITE_AUTH_ENABLED: "False" }, { WEBSITE_AUTH_ENABLED: undefined }, { WEBSITE_HOSTNAME: "" }, { SECOND_BRAIN_OWNER: "" }, { SECOND_BRAIN_KEY_HASH: KEY }]) assert.throws(() => doorFrom({ ...good, ...bad }))
  const r = spawnSync(process.execPath, [fileURLToPath(new URL("../src/cli.ts", import.meta.url)), "cloud", "serve"], { encoding: "utf8", env: { ...process.env, ...good, WEBSITE_AUTH_ENABLED: "False", SECOND_BRAIN_FOLDER: join(temp(), "n"), PORT: "0" }, timeout: 20_000 })
  assert.equal(r.status, 1)
  assert.match(r.stderr, /sign-in is off/)
})

test("notes can be brought in, and none that is here is replaced", async () => {
  const send = async (add: (f: FormData) => void) => {
    const f = new FormData()
    f.set("folder", folder)
    add(f)
    const r = await see("/bring", { method: "POST", headers: { ...cookie(OWNER), origin: front.base }, body: f })
    return { status: r.status, body: await r.text() }
  }
  const then = Date.parse("2025-03-04T10:00:00Z")
  const all = (f: FormData) => {
    f.set("dates", JSON.stringify({ "Vault/People/Ana.md": then }))
    for (const [name, text] of [["Vault/People/Ana.md", "---\nkind: friend\n---\nLikes tea"], ["Vault/Rent.md", "mine"], ["Vault/photo.png", "x"], ["Vault/.obsidian/x.md", "x"], ["Vault/../../out.md", "x"]]) f.append("whole", new File([text], name))
    f.append("some", new File(["one"], "Loose.md"))
  }
  const first = await send(all)
  assert.equal(first.status, 200)
  assert.match(first.body, /Brought in 2 notes/)
  assert.match(first.body, /3 other files were left out/)
  assert.match(first.body, /<li>Rent\.md<\/li>/)
  const ana = brain.store.file("People/Ana.md")
  assert.equal(ana.bytes.toString(), "---\nkind: friend\n---\nLikes tea")
  assert.equal(ana.changed.getTime(), then)
  assert.equal(brain.store.read("Rent.md").text, "Due on the first")
  assert.match((await send(all)).body, /Nothing new to bring in.*2 notes were here already/s)
  assert.equal((await send(() => {})).status, 400)
  assert.equal((await send(f => f.append("some", new File([new Uint8Array(26_000_000)], "Big.md")))).status, 413)
  assert.equal((await send(f => f.set("folder", "x"))).status, 409)
  // One file with a name that is too long, or a date that is no date, does not stop the others.
  const odd = await send(f => { f.set("dates", '{"One.md":{"valueOf":1,"toString":1}}'); for (const name of ["One", "x".repeat(300), "Three"]) f.append("some", new File([name], `${name}.md`)) })
  assert.match(odd.body, /Brought in 2 notes.*names cannot be used here.*xxx/s)
  assert.equal((await see(`/note?id=${"x".repeat(300)}.md`, { headers: cookie(OWNER) })).status, 404)
  // A note that could not be saved again after a change must not come in.
  const big = await send(f => f.append("some", new File([new Uint8Array(5_000_001)], "Big.md")))
  assert.match(big.body, /5 MB at most.*Big\.md/s)
  assert.throws(() => brain.store.read("Big.md"))
  // The biggest note that can be saved comes back from a copy, with its title and tags on top.
  const most = brain.store.add({ title: "Most", text: "東".repeat(1_666_666), tags: ["big"] }), bytes = brain.store.file(most.id).bytes
  brain.store.discard(most.id, most.version)
  assert.match((await send(f => f.append("some", new File([new Uint8Array(bytes)], "Most.md")))).body, /Brought in 1 note/)
  // What stands above the text counts as well, or a note could grow past what can be sent back.
  assert.match((await send(f => f.append("some", new File([`---\nx: ${"a".repeat(1_000_001)}\n---\nshort`], "Head.md")))).body, /5 MB at most.*Head/s)
  assert.throws(() => brain.store.add({ title: "Over", text: "東".repeat(1_666_667) }), /5 MB/)
})

/** Read a zip with nothing of ours: its list, then each file. */
function unzip(b: Buffer): Record<string, string> {
  const end = b.lastIndexOf("PK\x05\x06"), found: Record<string, string> = {}
  for (let n = b.readUInt16LE(end + 10), p = b.readUInt32LE(end + 16); n--;) {
    const size = b.readUInt32LE(p + 20), long = b.readUInt16LE(p + 28), from = b.readUInt32LE(p + 42), name = b.toString("utf8", p + 46, p + 46 + long)
    const start = from + 30 + b.readUInt16LE(from + 26) + b.readUInt16LE(from + 28)
    found[name] = inflateRawSync(b.subarray(start, start + size)).toString()
    p += 46 + long + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32)
  }
  return found
}

test("a copy holds every note as it is", async () => {
  brain.store.add({ title: "Überfahrt 東京", text: "ok" })
  const r = await see("/copy", { headers: cookie(OWNER) })
  assert.match(r.headers.get("content-disposition")!, /second-brain-\d{4}-\d\d-\d\d\.zip/)
  const inside = unzip(Buffer.from(await r.arrayBuffer()))
  assert.deepEqual(Object.keys(inside).sort(), brain.store.list().map(n => n.id).sort())
  for (const { id } of brain.store.list()) assert.equal(inside[id], brain.store.file(id).bytes.toString())
  // One that cannot be read must not be left out in silence.
  const real = brain.store.file
  brain.store.file = id => { if (id === "Rent.md") throw Object.assign(new Error("disk"), { code: "EIO" }); return real.call(brain.store, id) }
  const said = console.error
  console.error = () => {}
  try { assert.equal((await see("/copy", { headers: cookie(OWNER) })).status, 500) } finally { brain.store.file = real; console.error = said }
  const file = join(temp(), "x.zip")
  writeFileSync(file, zip([{ name: "a/b.md", bytes: Buffer.from("hello"), changed: new Date() }]))
  if (process.platform !== "win32") assert.equal(spawnSync("unzip", ["-tq", file]).status, 0)
})

test("a brain that is the only one sees its own changes at once, and looks at the folder seldom", () => {
  const where = temp(), own = new Brain(where, true)
  let looks = 0
  const real = own.store.list.bind(own.store)
  own.store.list = () => { looks++; return real() }
  const a = own.store.add({ title: "One", text: "alpha" })
  assert.equal(own.search("alpha").length, 1)
  const b = own.store.update(a.id, "beta", a.version)
  assert.equal(own.search("alpha").length, 0)
  assert.equal(own.search("beta").length, 1)
  own.store.remove(b.id, b.version)
  assert.equal(own.search("beta").length, 0)
  own.store.restore(b.id, own.store.history(b.id)[0], "")
  assert.equal(own.search("beta").length, 1)
  own.store.bring("Sub/Two.md", Buffer.from("gamma"))
  assert.equal(own.graph().dots.length, 2)
  assert.equal(looks, 2, "once at the start, and once for a name that was not known")
  // A shared disk in the cloud cannot lock, so nothing may ask it to.
  assert.ok(!existsSync(join(where, ".history", ".lock")))
})

/** Ask the stand-in with the path as it is. */
const aside = (base: string, path: string, headers: Record<string, string>) => new Promise<{ status: number; location: string }>((done, fail) => {
  request({ host: "127.0.0.1", port: new URL(base).port, path, headers }, a => { a.resume(); done({ status: a.statusCode!, location: a.headers.location ?? "" }) }).on("error", fail).end()
})

/** What a group holds once a brain is made, the way Azure is asked for it. */
const WHOLE = ["x-brain", "ana-brain"].flatMap(n => [`Microsoft.Web/serverFarms/${n}-plan`, `Microsoft.Web/sites/${n}`]).join("\n")

/** Azure, as far as making a brain goes. It remembers what was asked. */
function pretend(over: Partial<Tools> = {}, answers: Record<string, string> = {}) {
  const asked: string[][] = [], handed: { by: string; text: string }[] = [], said: string[] = [], memory = join(temp(), "cloud.json")
  let mark = "", app = "", parts = ""
  const tools: Tools = {
    memory, say: t => said.push(t), copy: () => true, wait: async () => {}, patience: 5000, pack: f => { mkdirSync(join(f, "src")); writeFileSync(join(f, "src", "cli.ts"), "x") },
    fetch: async (to, init) => String(to).startsWith("https://prices") ? Response.json({ Items: [{ retailPrice: 0.017, unitOfMeasure: "1 Hour" }] }) : through(front.base)(to as string, init),
    raw: (_, path, headers) => aside(front.base, path, headers),
    az: (...args) => {
      asked.push(args)
      // Another person on the same computer can see what a command was started with, but not what is in the file.
      args.forEach((a, i) => { if (a.startsWith("@")) handed.push({ by: `${args.slice(0, args.findIndex(w => w.startsWith("-"))).join(" ")} ${args[i - 1]}`, text: readFileSync(a.slice(1), "utf8") }) })
      const line = args.join(" "), found = Object.entries(answers).find(([k]) => line.startsWith(k))
      if (found) return found[1]
      if (line.startsWith("account show")) return JSON.stringify({ id: "sub-1", name: "Mine", tenantId: "tenant-1", user: { name: "ana@example.com", type: "user" } })
      if (line === "version -o json") return '{"azure-cli":"2.70.0"}'
      // Azure's command line may be set to answer in a table.
      if (line.startsWith("rest --method post") && !line.endsWith("-o json")) return "Name  NameAvailable"
      if (line.startsWith("rest --method post")) return '{"nameAvailable":true}'
      if (line.startsWith("deployment group create")) { app = mark; parts = WHOLE }
      if (line.startsWith("group create")) mark = /second-brain=(\w+)/.exec(line)![1]
      if (line.startsWith("resource list")) {
        assert.equal(line, `resource list --resource-group ${JSON.parse(readFileSync(memory, "utf8")).group} -o json --subscription sub-1`)
        return JSON.stringify(parts.split("\n").filter(Boolean).map(p => { const [what, whose = mark] = p.split(" "), cut = what.lastIndexOf("/"); return { type: what.slice(0, cut), name: what.slice(cut + 1), tags: { "second-brain": whose } } }))
      }
      if (line.startsWith("webapp list")) return JSON.stringify(app ? [{ name: "x", tags: { "second-brain": app } }, { name: "x-brain", tags: { "second-brain": app } }, { name: "ana-brain", tags: { "second-brain": app } }] : [])
      if (line.startsWith("group exists")) return String(!!mark)
      if (line.startsWith("group show")) return JSON.stringify({ tags: { "second-brain": mark } })
      if (line.startsWith("ad signed-in-user")) return OWNER
      if (line.startsWith("ad app create")) return "app-1"
      if (line.startsWith("ad sp list")) return "0"
      if (line.startsWith("deployment group create")) return JSON.stringify({ host: { value: DOOR.host }, identityPrincipalId: { value: "identity-1" } })
      return ""
    }, ...over,
  }
  return { tools, asked, handed, said, memory, own: (m: string, a = m, p = a ? WHOLE : "") => { mark = m; app = a; parts = p }, changes: () => asked.map(a => a.join(" ")).filter(l => /\b(create|update|deploy|set|register|delete|stop)\b/.test(l)) }
}

test("a plan names the account and the price, and makes nothing", async () => {
  const p = pretend()
  await cloud("plan", { name: "ana-brain", region: "uksouth" }, p.tools)
  assert.match(p.said.join("\n"), /ana@example\.com[^]*Mine \(sub-1\)[^]*\$12\.41 a month before tax[^]*\$0\.017 an hour[^]*Nothing has been made/)
  await cloud("make", { name: "ana-brain", region: "uksouth", subscription: "sub-1" }, p.tools)
  assert.deepEqual(p.changes(), [])
  assert.ok(!existsSync(p.memory))
  await assert.rejects(cloud("plan", { region: "nowhere" }, { ...p.tools, fetch: async () => Response.json({ Items: [] }) }), /no price/)
})

test("a region that has no room is found out before anything is made, and another can be chosen", async () => {
  const p = pretend(), go = { name: "ana-brain", region: "eastus2", subscription: "sub-1", go: true }
  const small = { ...p.tools, az: (...a: string[]) => {
    if (a[1] === "sub" && a.includes("eastus2")) { p.asked.push(a); throw new Stop("Azure said no: SubscriptionIsOverQuotaForSku") }
    return p.tools.az(...a)
  } }
  for (const how of ["plan", "make"]) await assert.rejects(cloud(how, go, small), /none of the small web apps in eastus2.*another --region/)
  assert.deepEqual(p.changes(), [])
  assert.ok(!existsSync(p.memory))
  // One that stopped halfway for another reason can still move, as long as there is no app.
  writeFileSync(p.memory, JSON.stringify({ mark: "m", subscription: "sub-1", tenant: "tenant-1", owner: OWNER, group: "second-brain-ana-brain-m", name: "ana-brain", region: "eastus2", key: KEY }))
  p.own("m", "")
  await cloud("plan", {}, small)
  assert.match(p.said.join(), /not finished.*none of the small web apps in eastus2.*delete the group second-brain-ana-brain-m/s)
  assert.doesNotMatch(p.said.join(), /cloud make/, "a command that is known to fail is not given")
  // What is there already stays where it is, and needs no more room.
  p.own("m", "", "Microsoft.Web/serverFarms/ana-brain-plan")
  for (const how of ["plan", "make"]) await assert.rejects(cloud(how, { ...go, region: "eastus" }, small), /are in eastus2 already/)
  assert.equal(JSON.parse(readFileSync(p.memory, "utf8")).region, "eastus2")
  await cloud("plan", {}, small)
  assert.match(p.said.at(-1)!, /cloud make --name ana-brain --region eastus2/)
  // One of the same name that somebody else put in the group would be changed by setup.
  for (const theirs of ["Microsoft.Web/serverFarms/ana-brain-plan", "Microsoft.ManagedIdentity/userAssignedIdentities/ana-brain-identity"]) {
    p.own("m", "", `${theirs} somebody`)
    const before = p.changes().length
    for (const how of ["plan", "make"]) await assert.rejects(cloud(how, go, p.tools), /ana-brain-(plan|identity) in the group .* is not the one that this computer made/)
    assert.equal(p.changes().length, before)
    // Nor is the group called safe to delete when the address was taken as well.
    const taken: Tools = { ...p.tools, az: (...a) => a[0] === "rest" ? '{"nameAvailable":false}' : p.tools.az(...a) }
    for (const how of ["plan", "make"]) await assert.rejects(cloud(how, go, taken), (e: Error) => /is not the one that this computer made/.test(e.message) && !/delete/.test(e.message))
  }
  // And one that is put there while setup runs: no advice to delete it with the group.
  p.own("m", "")
  let ran = 0
  await assert.rejects(cloud("make", go, { ...p.tools, az: (...a) => { assert.notEqual(a.slice(0, 3).join(" "), "deployment group create"); if (a.slice(0, 3).join(" ") === "deployment group validate" && ++ran) p.own("m", "", "Microsoft.Web/serverFarms/ana-brain-plan somebody"); return p.tools.az(...a) } }), (e: Error) => /ana-brain-plan in the group .* is not the one/.test(e.message) && !/delete/.test(e.message))
  assert.equal(ran, 1)
  // The app itself, swapped after it was looked at.
  p.own("m")
  let looks = 0
  await assert.rejects(cloud("make", go, { ...p.tools, az: (...a) => { assert.notEqual(a.slice(0, 3).join(" "), "deployment group create"); if (a[0] === "resource" && ++looks === 2) p.own("m", "m", "Microsoft.Web/sites/ana-brain somebody"); return p.tools.az(...a) } }), (e: Error) => /ana-brain in the group .* is not the one/.test(e.message) && !/delete/.test(e.message))
  // It may have notes in it, also when the connection was lost before its address was written down.
  p.own("m")
  await assert.rejects(cloud("make", go, { ...p.tools, az: (...a) => { if (a.slice(0, 3).join(" ") === "deployment group validate") throw new Stop("no"); return p.tools.az(...a) } }), /take a copy of any notes you have in it, then delete that group/)
  p.own("m", "")
  await cloud("make", { ...go, region: "eastus" }, small)
  assert.equal(JSON.parse(readFileSync(p.memory, "utf8")).region, "eastus")
  assert.ok(p.asked.some(a => a[1] === "group" && a[2] === "create" && a.includes("location=eastus")))
  await assert.rejects(cloud("make", go, small), /are in eastus already/)
  // The app is there, and setup stopped before its address was written down.
  const cut = JSON.parse(readFileSync(p.memory, "utf8"))
  writeFileSync(p.memory, JSON.stringify({ ...cut, host: undefined }))
  for (const how of ["plan", "make"]) await assert.rejects(cloud(how, { ...go, region: "uksouth" }, p.tools), /are in eastus already/)
  assert.equal(JSON.parse(readFileSync(p.memory, "utf8")).region, "eastus")
  await assert.rejects(cloud("plan", { region: "uksouth" }, p.tools), (e: Error) => /Your notes may be in it/.test(e.message) && !/delete/.test(e.message))
  // An identity alone, or somebody's other plan, still needs room for the web app.
  p.own("m", "", "Microsoft.ManagedIdentity/userAssignedIdentities/ana-brain-plan\nMicrosoft.Web/serverFarms/other-plan")
  await assert.rejects(cloud("make", { ...go, region: "eastus" }, { ...p.tools, az: (...a) => { if (a[1] === "sub") throw new Stop("SubscriptionIsOverQuotaForSku"); return p.tools.az(...a) } }), /none of the small web apps in eastus\..*delete the group .* once you have seen that nothing else is in it, and then choose another --region/)
  writeFileSync(p.memory, JSON.stringify(cut))
  // Azure says that there is no room only after the account was made ready.
  for (const mark of ["", "m"]) {
    const late = pretend()
    writeFileSync(late.memory, JSON.stringify(cut))
    late.own(mark || "", "")
    let ready = false
    await assert.rejects(cloud("make", { ...go, region: "eastus" }, { ...late.tools, az: (...a) => { if (a[1] === "register") ready = true; if (a[1] === "sub") throw new Stop(ready ? "SubscriptionIsOverQuotaForSku" : "not registered"); return late.tools.az(...a) } }),
      (e: Error) => /none of the small web apps in eastus\..*To stop instead.*app-1/s.test(e.message) && !/same command|cloud make/.test(e.message))
  }
  // The group changed hands meanwhile, so nothing is said about deleting it.
  const swapped = pretend()
  writeFileSync(swapped.memory, JSON.stringify(cut))
  swapped.own("m", "", "Microsoft.ManagedIdentity/userAssignedIdentities/ana-brain-identity")
  let ready = false
  await assert.rejects(cloud("make", { ...go, region: "eastus" }, { ...swapped.tools, az: (...a) => { if (a[1] === "register") { ready = true; swapped.own("theirs") } if (a[1] === "sub") throw new Stop(ready ? "SubscriptionIsOverQuotaForSku" : "not registered"); return swapped.tools.az(...a) } }),
    (e: Error) => /none of the small web apps/.test(e.message) && !/delete the group/.test(e.message))
  // One that was finished and deleted can be made again somewhere else.
  const moved = pretend()
  writeFileSync(moved.memory, JSON.stringify(cut))
  await cloud("plan", { region: "uksouth" }, moved.tools)
  assert.match(moved.said.join(), /cloud make --name ana-brain --region uksouth/)
  const gone = pretend()
  writeFileSync(gone.memory, readFileSync(p.memory))
  await assert.rejects(cloud("plan", {}, { ...gone.tools, az: (...a) => { if (a[1] === "sub") throw new Stop("SubscriptionIsOverQuotaForSku"); return gone.tools.az(...a) } }), /none of the small web apps in eastus\..*app registration with the ID app-1/s)
  // Any other answer is not a reason to stop here, because making it says more.
  const odd = pretend()
  await cloud("plan", { name: "ana-brain", region: "uksouth" }, { ...odd.tools, az: (...a) => { if (a[1] === "sub") throw new Stop("not ready"); return odd.tools.az(...a) } })
  assert.match(odd.said.join(), /Nothing has been made/)
})

test("nothing is made in a subscription that was not named, or in somebody else's group", async () => {
  const p = pretend(), go = { name: "ana-brain", region: "uksouth", go: true }
  await assert.rejects(cloud("make", go, p.tools), /which subscription/)
  await assert.rejects(cloud("make", { ...go, subscription: "sub-2" }, p.tools), /which subscription/)
  await assert.rejects(cloud("make", { ...go, name: "Ana's; rm" }, p.tools), /small letters/)
  assert.deepEqual(p.changes(), [])
  // Another subscription can be named, as long as it is in the organisation that is in use.
  const other = (tenantId: string) => pretend({}, { "account show --subscription sub-2": JSON.stringify({ id: "sub-2", name: "Second", tenantId, user: { name: "ana@example.com", type: "user" } }) })
  const near = other("tenant-1"), far = other("tenant-2")
  await cloud("plan", { ...go, subscription: "sub-2" }, near.tools)
  assert.match(near.said.join(), /Second \(sub-2\).*--subscription sub-2/s)
  await assert.rejects(cloud("make", { ...go, subscription: "sub-2" }, far.tools), /another organisation/)
  assert.deepEqual([...near.changes(), ...far.changes()], [])
  const taken = pretend({}, { "group exists": "true" })
  await assert.rejects(cloud("make", { ...go, subscription: "sub-1" }, taken.tools), /already/)
  assert.deepEqual(taken.changes(), [])
  const program = pretend({}, { "account show": JSON.stringify({ id: "sub-1", name: "x", tenantId: "t", user: { name: "x", type: "servicePrincipal" } }) })
  await assert.rejects(cloud("make", { ...go, subscription: "sub-1" }, program.tools), /not a person/)
})

test("making one goes through every step, carries on after a stop, and never shows the key", async () => {
  const p = pretend(), go = { name: "ana-brain", region: "uksouth", subscription: "sub-1", go: true }
  // The stand-in has a key of its own, so take the check out of this one.
  await assert.rejects(cloud("make", go, { ...p.tools, az: (...a) => { if (a[0] === "webapp") { p.asked.push(a); throw new Error("stopped halfway") } return p.tools.az(...a) } }), /halfway/)
  const half = JSON.parse(readFileSync(p.memory, "utf8"))
  assert.equal(half.host, undefined)
  if (process.platform !== "win32") assert.equal(statSync(p.memory).mode & 0o777, 0o600)
  await assert.rejects(cloud("check", {}, p.tools), /started and is not finished.*cloud plan/s)
  writeFileSync(p.memory, JSON.stringify({ ...half, key: KEY }))
  // By now there is a group, which has to be the one that this computer made.
  let mark = "somebody else's"
  const az = (...a: string[]) => a[1] === "exists" ? "true" : a[0] === "group" && a[1] === "show" ? JSON.stringify({ tags: { "second-brain": mark } }) : p.tools.az(...a), before = p.changes().length
  await assert.rejects(cloud("make", go, { ...p.tools, az }), /this computer did not make it/)
  assert.equal(p.changes().length, before)
  mark = half.mark
  const first = p.asked.length
  await cloud("make", go, { ...p.tools, az, fetch: through(front.base) })
  assert.ok(p.asked.length)
  const lines = p.asked.slice(first).map(a => a.join(" "))
  assert.equal(p.asked.filter(a => a.join(" ").startsWith("ad app create")).length, 1)
  assert.ok(lines.some(l => l.includes(`https://${DOOR.host}/.auth/login/aad/callback`)))
  const deploy = lines.findLast(l => l.startsWith("deployment group create"))!
  for (const part of ["name=ana-brain", `ownerId=${OWNER}`, "clientId=app-1", "--subscription sub-1"]) assert.ok(deploy.includes(part), part)
  assert.deepEqual(p.handed.filter(f => JSON.parse(f.text).parameters?.keyHash.value === hashOf(KEY)).map(f => f.by), ["deployment group validate --parameters", "deployment group create --parameters"])
  for (const secret of [half.key, KEY].flatMap(k => [k, hashOf(k)])) assert.ok(![...p.asked.flat(), ...p.said].some(a => a.includes(secret)))
  assert.ok(lines.some(l => l.startsWith("deployment group validate")))
  assert.ok(lines.findIndex(l => l.startsWith("deployment group validate")) < lines.findIndex(l => l.startsWith("deployment group create")))
  for (const text of [...p.asked.flat(), ...p.said]) for (const secret of [KEY, half.key]) assert.ok(!text.includes(secret))
  assert.match(p.said.join("\n"), /WORKING/)
  // Made again after its group was deleted, it has another identity, which the sign-in has to learn.
  const old = pretend({}, { "ad app federated-credential list": "identity-0" })
  writeFileSync(old.memory, JSON.stringify({ ...half, key: KEY, clientId: "app-1" }))
  await cloud("make", go, old.tools)
  assert.ok(old.changes().some(l => l.startsWith("ad app federated-credential update")))
  assert.ok(!readdirSync(brain.store.folder).some(f => f.startsWith("Setup check")), "the test note is gone")
  assert.ok(!brain.store.deleted().some(f => f.startsWith("Setup check")))
})

const made = (p: ReturnType<typeof pretend>) => { p.own("m"); writeFileSync(p.memory, JSON.stringify({ mark: "m", subscription: "sub-1", tenant: "tenant-1", owner: OWNER, group: "second-brain-x", name: "x", region: "uksouth", key: KEY, clientId: "app-1", host: DOOR.host })) }

test("the check says NOT SAFE when somebody could get in", async () => {
  const open = await azure(port, { signsIn: false, strips: false })
  try {
    const p = pretend({ fetch: through(open.base), raw: (_, path, headers) => aside(open.base, path, headers) })
    made(p)
    await assert.rejects(cloud("check", {}, p.tools), /NOT SAFE.*made-up sign-in.*az webapp stop/s)
  } finally { open.close() }
  const wrong = pretend({ fetch: async () => new Response("", { status: 302, headers: { location: "https://login.example.com/", "x-build": "x" } }) })
  made(wrong)
  await assert.rejects(cloud("check", {}, wrong.tools), /NOT SAFE/)
  const other = pretend({ fetch: async (to, init) => String(to).endsWith("/mcp") ? through(front.base)(to as string, init) : new Response("", { status: 302, headers: { location: "https://login.microsoftonline.com/t/authorize?client_id=another" } }) })
  made(other)
  await assert.rejects(cloud("check", {}, other.tools), /leads to an app that is not yours/)
  const early = pretend({ fetch: async () => new Response("Your app is being started", { status: 200 }) })
  made(early)
  await assert.rejects(cloud("check", {}, early.tools), /it is not the brain/)
  const down = pretend({ fetch: async () => { throw new Error("no answer") } })
  made(down)
  await assert.rejects(cloud("check", {}, down.tools), /NOT WORKING/)
})

test("the check does not say WORKING when its note is left behind", async () => {
  const p = pretend({ fetch: async (to, init) => String(to).includes("?tested=") ? new Response("", { status: 500 }) : through(front.base)(to as string, init) })
  made(p)
  await assert.rejects(cloud("check", {}, p.tools), /could not be removed/)
  assert.doesNotMatch(p.said.join(), /WORKING/)
  for (const n of brain.store.list()) if (n.id.startsWith("Setup check")) brain.store.discard(n.id, brain.store.read(n.id).version)
})

/** A brain that has taken in the new key. */
const takes = (memory: () => string) => (async to => {
  const { key, next } = JSON.parse(readFileSync(memory(), "utf8"))
  return new Response(proofOf(hashOf(next ?? key), URL.parse(String(to))!.searchParams.get("prove")!), { headers: { "x-build": "x" } })
}) as typeof fetch
test("a change of key that stops halfway can be finished", async () => {
  const p: ReturnType<typeof pretend> = pretend({ fetch: takes(() => p.memory) })
  made(p)
  await assert.rejects(cloud("key", { new: true, go: true }, { ...p.tools, az: (...a) => { if (a[1] === "config") throw new Error("cut off"); return p.tools.az(...a) } }), /cut off/)
  const half = JSON.parse(readFileSync(p.memory, "utf8"))
  assert.equal(half.key, KEY)
  assert.ok(half.next)
  await assert.rejects(cloud("check", {}, p.tools), /did not finish/)
  await cloud("key", { new: true, go: true }, p.tools)
  const whole = JSON.parse(readFileSync(p.memory, "utf8"))
  assert.equal(whole.key, half.next, "Azure may have had this one already, so no third key is made")
  assert.equal(whole.next, undefined)
  assert.deepEqual(p.handed.at(-1), { by: "webapp config appsettings set --settings", text: JSON.stringify({ SECOND_BRAIN_KEY_HASH: hashOf(whole.key) }) })
})

test("a setup that is run again finishes a change of key, and never brings the old one back", async () => {
  const p = pretend({ fetch: through(front.base) }), state = { mark: "m", subscription: "sub-1", tenant: "tenant-1", owner: OWNER, group: "second-brain-x-brain", name: "x-brain", region: "uksouth", key: "old", next: KEY, clientId: "app-1", host: DOOR.host }, go = { name: "x-brain", region: "uksouth", subscription: "sub-1", go: true }
  writeFileSync(p.memory, JSON.stringify(state))
  p.own("m")
  await assert.rejects(cloud("make", go, { ...p.tools, az: (...a) => { if (a[0] === "deployment") throw new Stop("no room"); return p.tools.az(...a) } }), /no room/)
  assert.deepEqual([JSON.parse(readFileSync(p.memory, "utf8"))].map(m => [m.key, m.next]), [["old", KEY]])
  await cloud("make", go, p.tools)
  assert.deepEqual([JSON.parse(readFileSync(p.memory, "utf8"))].map(m => [m.key, m.next]), [[KEY, undefined]])
  assert.ok(![...p.asked.flat(), ...p.handed.map(f => f.text)].some(a => a.includes(hashOf("old"))))
})

test("a new key is never sent to an app that somebody else made under the same name", async () => {
  for (const [mark, app, says] of [["theirs", "theirs", /did not make it/], ["", "", /not in Azure any more.*cloud make/s], ["m", "theirs", /not the one that this computer made/]] as const) {
    const p: ReturnType<typeof pretend> = pretend({ fetch: takes(() => p.memory) })
    made(p)
    p.own(mark, app)
    for (const [how, options] of [["key", { new: true, go: true }], ["update", { go: true }]] as const) await assert.rejects(cloud(how, options, p.tools), says)
    assert.deepEqual(p.changes(), [])
    assert.equal(JSON.parse(readFileSync(p.memory, "utf8")).next, undefined)
  }
})

test("setting up again leaves a replaced app alone, needs the same person, and does not use a key that may be known", async () => {
  const go = { name: "x-brain", region: "uksouth", subscription: "sub-1", go: true }
  const state = { mark: "m", subscription: "sub-1", tenant: "tenant-1", owner: OWNER, group: "second-brain-x-brain-m", name: "x-brain", region: "uksouth", key: KEY, clientId: "app-1", host: DOOR.host }
  const replaced = pretend(), other = pretend({}, { "ad signed-in-user": OTHER }), gone = pretend()
  for (const p of [replaced, other, gone]) writeFileSync(p.memory, JSON.stringify(state))
  replaced.own("m", "theirs"); other.own("m")
  await assert.rejects(cloud("make", go, replaced.tools), /not the one that this computer made/)
  for (const how of ["plan", "make"]) await assert.rejects(cloud(how, go, other.tools), /started by somebody else/)
  assert.deepEqual([...replaced.changes(), ...other.changes()], [])
  await assert.rejects(cloud("make", go, gone.tools), /key on this computer/)
  assert.equal(JSON.parse(readFileSync(gone.memory, "utf8")).host, DOOR.host, "the address is known again once the app is there")
  assert.notEqual(JSON.parse(readFileSync(gone.memory, "utf8")).group, state.group, "a group that is made again has a new name")
  assert.ok(![...gone.asked.flat(), ...gone.handed.map(f => f.text)].some(a => a.includes(hashOf(KEY))), "the stand-in still has the old key, and was not given it again")
  // Swapped while the app was being packed.
  const slow = pretend()
  writeFileSync(slow.memory, JSON.stringify(state))
  slow.own("m")
  await assert.rejects(cloud("update", { go: true }, { ...slow.tools, pack: f => { slow.tools.pack(f); slow.own("m", "theirs") } }), /not the one that this computer made/)
  assert.deepEqual(slow.changes(), [])
  // Azure stops answering: no advice to delete anything that was not looked at.
  const mute = pretend()
  writeFileSync(mute.memory, JSON.stringify(state))
  mute.own("m")
  let silent = false
  await assert.rejects(cloud("make", go, { ...mute.tools, az: (...a) => { if (a[0] === "deployment") { silent = true; throw new Stop("cut off") } if (silent && a[0] === "webapp") throw new Stop("no answer"); return mute.tools.az(...a) } }), (e: Error) => /cut off/.test(e.message) && !/elete/.test(e.message))
  // Deleted while the account was made ready: its name is known by now, so it is not used again.
  const lost = pretend()
  writeFileSync(lost.memory, JSON.stringify(state))
  lost.own("m")
  await assert.rejects(cloud("make", go, { ...lost.tools, az: (...a) => { if (a[1] === "register") lost.own(""); return lost.tools.az(...a) } }), /deleted a moment ago/)
  assert.ok(!lost.asked.some(a => a[0] === "group" && a[1] === "create"))
  await cloud("plan", {}, lost.tools)
  assert.match(lost.said.join(), /second-brain-x-brain-xxxxxx/)
  assert.doesNotMatch(lost.said.join(), /second-brain-x-brain-m\b/)
  // Its address may belong to somebody else once the app is gone.
  const half = pretend()
  writeFileSync(half.memory, JSON.stringify(state))
  half.own("m", "")
  await cloud("plan", {}, half.tools)
  assert.match(half.said.join(), /app is gone from this group.*cloud make.*app registration with the ID app-1/s)
  const stuck = pretend({}, { "rest --method post": '{"nameAvailable":false}' })
  writeFileSync(stuck.memory, JSON.stringify(state))
  stuck.own("m", "")
  await cloud("plan", {}, stuck.tools)
  assert.match(stuck.said.join(), /somebody else has the address.*second-brain-x-brain-m may still be costing.*app-1/s)
  await assert.rejects(cloud("make", go, stuck.tools), /may still be costing/)
  assert.deepEqual(stuck.changes(), [])
  const unsure = pretend()
  writeFileSync(unsure.memory, JSON.stringify(state))
  unsure.own("m", "")
  await cloud("plan", {}, { ...unsure.tools, az: (...a) => { if (a[0] === "rest") throw new Stop("no answer"); return unsure.tools.az(...a) } })
  assert.match(unsure.said.join(), /does not say whether.*second-brain-x-brain-m may be costing.*app-1/s)
  // The group is gone and the sign-in is not.
  for (const rest of ["", "no answer"]) {
    const left = pretend(rest ? { fetch: (async () => { throw new Error("away") }) as typeof fetch } : {})
    writeFileSync(left.memory, JSON.stringify(state))
    await cloud("plan", {}, { ...left.tools, az: (...a) => { if (rest && a[0] === "rest") throw new Stop(rest); return left.tools.az(...a) } })
    assert.equal(/run cloud plan again first/.test(left.said.join()), !!rest)
    assert.equal(/price list does not answer/.test(left.said.join()), !!rest)
    assert.doesNotMatch(left.said.join(), /You pay until/)
    assert.match(left.said.join(), /not in Azure any more.*cloud make.*To stop instead, delete the app registration with the ID app-1/s)
  }
  // The connection was lost just after the sign-in was made, so its ID was not kept.
  const { clientId: _, ...unkept } = state as typeof state & { clientId: string }
  for (const [found, says] of [["app-9", /app registration with the ID app-9/], ["app-8\napp-9", /app registrations with the IDs app-8 and app-9/], ["", null], [undefined, /run cloud plan again, which names an app registration that is left/]] as const) for (const mark of ["", "m"]) {
    const cut = pretend({}, { "ad app list --show-mine": found ?? "" })
    writeFileSync(cut.memory, JSON.stringify(unkept))
    if (mark) cut.own("m", "")
    await cloud("plan", {}, { ...cut.tools, az: (...a) => { if (found === undefined && a[1] === "app") throw new Stop("no answer"); return cut.tools.az(...a) } })
    // It is known by this brain's own mark.
    if (found !== undefined) assert.ok(cut.asked.some(a => a.join(" ") === "ad app list --show-mine --display-name Second brain (x-brain) --query [?web.homePageUrl=='https://x-brain.azurewebsites.net/#m'].appId -o tsv"))
    if (says) assert.match(cut.said.join(), says)
    else assert.doesNotMatch(cut.said.join(), /app registration/i)
    // A name does not say whose it is, so nobody is told to delete by name.
    assert.doesNotMatch(cut.said.join(), /Second brain \(/)
    assert.equal(/delete all but one of these: app-8, app-9\. Then run:/.test(cut.said.join()), found === "app-8\napp-9")
    assert.deepEqual(cut.changes(), [])
  }
  // Setting up that stops early, or in the middle of making the sign-in, names it too. An ID that is no longer there is forgotten first.
  const early = pretend({}, { "rest --method post": '{"nameAvailable":false}', "ad app list --show-mine": "app-9" })
  writeFileSync(early.memory, JSON.stringify(unkept))
  early.own("m", "")
  await assert.rejects(cloud("make", go, early.tools), /app registration with the ID app-9/)
  for (const kept of [{}, { clientId: "app-old" }]) {
    let made = false
    const mid = pretend({}, { "ad app list --filter": "0" })
    writeFileSync(mid.memory, JSON.stringify({ ...unkept, ...kept }))
    mid.own("m", "")
    const cut: Tools["az"] = (...a) => {
      if (a.slice(0, 3).join(" ") === "ad app create") {
        assert.match(a.join(" "), /--display-name Second brain \(x-brain\) --web-home-page-url https:\/\/x-brain\.azurewebsites\.net\/#m /, "it carries the mark that it is looked for by")
        made = true
        throw new Stop("cut off")
      }
      return a.slice(0, 4).join(" ") === "ad app list --show-mine" ? made ? "app-9" : "" : mid.tools.az(...a)
    }
    await assert.rejects(cloud("make", go, { ...mid.tools, az: cut }), (e: Error) => /cut off/.test(e.message) && /app registration with the ID app-9/.test(e.message) && !/app-old/.test(e.message))
    await cloud("plan", {}, { ...mid.tools, az: cut })
    assert.match(mid.said.join(), /app registration with the ID app-9/)
    assert.doesNotMatch(mid.said.join(), /app-old/)
  }
  // Its app is there and its sign-in is not, or not yet the one the app uses: it is not called finished.
  for (const known of [{}, { clientId: "app-old" }] as { clientId?: string }[]) {
    const open = pretend({}, { "ad app list --show-mine": "", "ad app list --filter": "0" }), unfinished = () => {
      assert.match(open.said.join(), /its sign-in is not finished\..*cloud make/s)
      assert.doesNotMatch(open.said.join(), /You have this one already|undefined|app-old/)
      open.said.length = 0
    }
    writeFileSync(open.memory, JSON.stringify({ ...unkept, ...known }))
    open.own("m")
    await cloud("plan", {}, open.tools)
    unfinished()
    // Another one that was made for it is there, and the app does not use that one yet.
    await cloud("plan", {}, { ...open.tools, az: (...a) => a.slice(0, 4).join(" ") === "ad app list --show-mine" ? "app-9" : open.tools.az(...a) })
    unfinished()
    // It stops just after the new ID is kept, and from then on Azure knows that ID.
    let there = false
    const looked: string[] = [], next: Tools["az"] = (...a) => {
      if (a.slice(0, 4).join(" ") === "ad app list --filter") {
        looked.push(a.slice(4).join(" "))
        return there ? "1" : "0"
      }
      if (a.slice(0, 3).join(" ") === "ad app create") there = true
      if (a[0] === "deployment") throw new Stop("cut off")
      return open.tools.az(...a)
    }
    await assert.rejects(cloud("make", go, { ...open.tools, az: next }), /cut off/)
    assert.equal(JSON.parse(readFileSync(open.memory, "utf8")).clientId, "app-1")
    const ask = (id: string) => `appId eq '${id}' --query length(@) -o tsv`
    assert.deepEqual([...new Set(looked)], known.clientId ? [ask("app-old"), ask("app-1")] : [ask("app-1")])
    open.said.length = 0
    await cloud("plan", {}, { ...open.tools, az: next })
    unfinished()
    await cloud("make", go, { ...open.tools, az: (...a) => a.slice(0, 4).join(" ") === "ad app list --filter" ? "1" : open.tools.az(...a) })
    open.said.length = 0
    await cloud("plan", {}, { ...open.tools, az: (...a) => a.slice(0, 4).join(" ") === "ad app list --filter" ? "1" : open.tools.az(...a) })
    assert.match(open.said.join(), /You have this one already\. To stop.*the ID app-1/s)
    await cloud("plan", {}, { ...open.tools, az: (...a) => { if (a.slice(0, 3).join(" ") === "ad app list") throw new Stop("no answer"); return open.tools.az(...a) } })
    assert.match(open.said.join(), /You have this one already\..*the ID app-1, because.*run cloud plan again, which names any other app registration/s)
  }
  // Two were made: a third is not.
  const two = pretend({}, { "ad app list --show-mine": "app-8\napp-9" })
  writeFileSync(two.memory, JSON.stringify(unkept))
  two.own("m")
  await assert.rejects(cloud("make", go, two.tools), /2 sign-ins for this brain.*app-8, app-9/)
  assert.deepEqual(two.changes(), [])
  two.own("", "")
  await assert.rejects(cloud("make", go, two.tools), /2 sign-ins for this brain.*app-8, app-9/)
  assert.deepEqual([two.changes(), JSON.parse(readFileSync(two.memory, "utf8"))], [[], unkept])
  // The one in use is known: setting up goes on with it, and both are named to whoever wants to stop.
  const spare = pretend({}, { "ad app list --show-mine": "app-1\napp-9" })
  writeFileSync(spare.memory, JSON.stringify({ ...unkept, clientId: "app-1" }))
  spare.own("m")
  await cloud("plan", {}, spare.tools)
  assert.match(spare.said.join(), /You have this one already.*the app registrations with the IDs app-1 and app-9/s)
  await cloud("make", go, spare.tools)
  spare.own("", "")
  await cloud("plan", {}, { ...spare.tools, az: (...a) => { if (a.slice(0, 4).join(" ") === "ad app list --show-mine") throw new Stop("no answer"); return spare.tools.az(...a) } })
  assert.match(spare.said.join(), /the ID app-1, because.*run cloud plan again, which names any other app registration that is left/s)
  // One more turns up on the way.
  let looks = 0
  const late = pretend()
  writeFileSync(late.memory, JSON.stringify(unkept))
  late.own("m")
  await assert.rejects(cloud("make", go, { ...late.tools, az: (...a) => a.slice(0, 4).join(" ") === "ad app list --show-mine" ? looks++ ? "app-8\napp-9" : "" : late.tools.az(...a) }), /2 sign-ins for this brain.*the IDs app-8 and app-9/s)
  assert.ok(!late.asked.some(a => a.join(" ").startsWith("ad app create")))
  assert.doesNotMatch(readFileSync(late.memory, "utf8"), /twins|unsure|app-8/)
  // The group went away in the meantime.
  for (const [found, says] of [["app-9", /Nothing that costs money.*To try again, run the same command\. To stop instead, delete the app registration with the ID app-9/s], ["app-8\napp-9", /To try again, under App registrations in the Azure portal, delete all but one of these: app-8, app-9\. Then run the same command/]] as const) {
    const away = pretend({}, { "ad app list --filter": "0" })
    writeFileSync(away.memory, JSON.stringify(unkept))
    away.own("m", "")
    let after = ""
    await assert.rejects(cloud("make", go, { ...away.tools, az: (...a) => {
      if (a.slice(0, 3).join(" ") === "ad app create") { after = found; away.own("", ""); throw new Stop("cut off") }
      return a.slice(0, 4).join(" ") === "ad app list --show-mine" ? after : away.tools.az(...a)
    } }), says)
  }
  // Azure takes X-Brain and x-brain for one name.
  const capital = pretend()
  writeFileSync(capital.memory, JSON.stringify(state))
  capital.own("m")
  await assert.rejects(cloud("plan", {}, { ...capital.tools, az: (...a) => a[0] === "webapp" && a[1] === "list" ? JSON.stringify([{ name: "X-Brain", tags: {} }]) : capital.tools.az(...a) }), /not the one that this computer made/)
  const taken = pretend({}, { "rest --method post": '{"nameAvailable":false}' })
  writeFileSync(taken.memory, JSON.stringify(state))
  for (const how of ["plan", "make"]) await assert.rejects(cloud(how, go, taken.tools), (e: Error) => /somebody else has the address.*app-1/.test(e.message) && !/costing/.test(e.message))
  assert.deepEqual(taken.changes(), [])
  const fine = pretend()
  writeFileSync(fine.memory, JSON.stringify(state))
  fine.own("m")
  await cloud("plan", {}, fine.tools)
  assert.match(fine.said.join(), /To stop paying.*second-brain-x-brain-m.*app-1/s)
  // Swapped while it was being set up: no advice to delete what is there now.
  await assert.rejects(cloud("make", go, { ...fine.tools, az: (...a) => { if (a[0] === "deployment") { fine.own("theirs"); throw new Stop("no room") } return fine.tools.az(...a) } }), (e: Error) => /no room/.test(e.message) && !/elete/.test(e.message))
})

test("nothing is said about a brain that another command is making", async () => {
  const p = pretend()
  const lock = new DatabaseSync(`${p.memory}.lock`)
  lock.exec("begin immediate")
  try {
    for (const how of ["plan", "make"]) await assert.rejects(cloud(how, {}, p.tools), /Another command/)
    made(p)
    for (const how of ["plan", "make"]) await assert.rejects(cloud(how, {}, p.tools), /Another command/)
  } finally { lock.close() }
})

test("a group that somebody else makes while the account is made ready is left alone", async () => {
  const p = pretend(), go = { name: "ana-brain", region: "uksouth", subscription: "sub-1", go: true }
  await assert.rejects(cloud("make", go, { ...p.tools, az: (...a) => { if (a[1] === "register") p.own("theirs"); return p.tools.az(...a) } }), (e: Error) => /did not make it/.test(e.message) && !/elete/.test(e.message))
  assert.deepEqual(p.changes().filter(l => !l.startsWith("provider")), [])
  // The same when it takes the place of the one from an earlier try.
  const q = pretend()
  writeFileSync(q.memory, JSON.stringify({ mark: "m", subscription: "sub-1", tenant: "tenant-1", owner: OWNER, group: "second-brain-ana-brain-m", name: "ana-brain", region: "uksouth", key: KEY }))
  q.own("m")
  await assert.rejects(cloud("make", go, { ...q.tools, az: (...a) => { if (a[1] === "register") q.own("theirs"); return q.tools.az(...a) } }), (e: Error) => /did not make it/.test(e.message) && !/elete/.test(e.message))
})

test("a plan for a brain in another subscription says which one", async () => {
  const p = pretend({}, { "account show --subscription sub-2": JSON.stringify({ id: "sub-2", name: "Second", tenantId: "tenant-1", user: { name: "ana@example.com", type: "user" } }) })
  made(p)
  await assert.rejects(cloud("plan", { subscription: "sub-2" }, p.tools), /another subscription.*sub-1/)
})

test("a brain that takes the question and never answers is not waited for all day", async () => {
  let stopped = 0
  const p = pretend({ patience: 20, fetch: ((_, init) => new Promise((_done, fail) => init!.signal!.addEventListener("abort", () => { stopped++; fail(new Error("too slow")) }))) as typeof fetch }), from = Date.now()
  made(p)
  await assert.rejects(cloud("check", {}, p.tools), /does not answer/)
  const first = stopped
  assert.ok(first > 1, "each question was given up after a while")
  await assert.rejects(cloud("key", { new: true, go: true }, p.tools), /does not take it yet/)
  assert.ok(stopped > first + 1)
  assert.ok(Date.now() - from < 5000)
})

test("the key is never sent to something else that has the address now", async () => {
  let heard = ""
  const p = pretend({ fetch: (async (to, init) => {
    heard += String(to) + JSON.stringify([...new Headers(init?.headers)]) + String(init?.body ?? "")
    return new Response("[]", { status: String(to).endsWith("/mcp") ? 401 : 200, headers: { "x-build": "x" } })
  }) as typeof fetch })
  made(p)
  await assert.rejects(cloud("mcp", {}, p.tools), /so it was not sent/)
  await assert.rejects(cloud("key", {}, { ...p.tools, copy: () => assert.fail("the key was copied") }), /so the key was not copied/)
  assert.ok(!p.said.join().includes(DOOR.host), "nor is the address given to paste it into")
  assert.match(heard, /prove=/)
  assert.ok(!heard.includes(KEY) && !heard.includes(hashOf(KEY)))
  // Nor when it changes hands while an AI tool is connected.
  let theirs = false, after = ""
  const real = through(front.base), q = pretend({ fetch: (async (to, init) => {
    if (!theirs) { if (String(init?.body).includes("search_notes")) theirs = true; return real(to as string, init) }
    after += JSON.stringify([...new Headers(init?.headers)])
    return new Response("[]", { headers: { "x-build": "x" } })
  }) as typeof fetch })
  made(q)
  let waits = 0
  await assert.rejects(cloud("check", {}, { ...q.tools, wait: async () => { waits++ } }), /so it was not sent/)
  assert.equal(waits, 0, "a stranger is not asked again and again")
  assert.ok(after && !after.includes(KEY))
  for (const n of brain.store.list()) if (n.id.startsWith("Setup check")) brain.store.discard(n.id, brain.store.read(n.id).version)
  // What the brain says to prove itself is of no use for getting in.
  const question = "q".repeat(43), proof = await (await see(`/mcp?prove=${question}`, { method: "POST" })).text()
  assert.equal(proof, proofOf(DOOR.key, question))
  assert.equal((await see("/mcp", { ...list, headers: { ...list.headers, authorization: `Bearer ${proof}` } })).status, 401)
  for (const odd of ["", "short", `${question}x`]) assert.equal((await see(`/mcp?prove=${odd}`, { method: "POST" })).status, 401)
})

test("how to stop paying is said when the price list is away, and not when the app is somebody else's", async () => {
  const away = { fetch: (async () => { throw new Error("away") }) as typeof fetch }, p = pretend(away), q = pretend(away)
  made(p); made(q)
  q.own("m", "theirs")
  for (const t of [p, q]) writeFileSync(t.memory, JSON.stringify({ ...JSON.parse(readFileSync(t.memory, "utf8")), name: "x-brain" }))
  await cloud("plan", {}, p.tools)
  assert.match(p.said.join(), /price list does not answer.*To stop paying/s)
  await assert.rejects(cloud("plan", {}, q.tools), /not the one that this computer made/)
})

test("two commands cannot change the brain at the same time", async () => {
  let go = () => {}
  const p: ReturnType<typeof pretend> = pretend({ fetch: (async to => { await new Promise<void>(done => { go = done }); return takes(() => p.memory)(to as string) }) as typeof fetch })
  made(p)
  const first = cloud("key", { new: true, go: true }, p.tools)
  await assert.rejects(cloud("key", { new: true, go: true }, p.tools), /Another command/)
  go()
  await first
  assert.equal(p.changes().length, 1)
})

test("a brain that never starts is not waited for all day, and a failure is not hidden by the clean-up", async () => {
  let asked = 0
  const p = pretend({ fetch: async () => { asked++; return new Response("", { status: 503 }) } })
  made(p)
  await assert.rejects(cloud("check", {}, p.tools), /NOT WORKING/)
  assert.equal(asked, 40)
  const real = brain.search
  brain.search = () => []
  const q = pretend({ fetch: async (to, init) => String(to).includes("?tested=") ? new Response("", { status: 500 }) : through(front.base)(to as string, init) })
  made(q)
  try { await assert.rejects(cloud("check", {}, q.tools), /search did not find it.*could not be removed/s) } finally { brain.search = real }
  for (const n of brain.store.list()) if (n.id.startsWith("Setup check")) brain.store.discard(n.id, brain.store.read(n.id).version)
})

test("asking for help does nothing else", () => {
  const r = spawnSync(process.execPath, [fileURLToPath(new URL("../src/cli.ts", import.meta.url)), "cloud", "key", "--new", "--go", "--help"], { encoding: "utf8", env: { ...process.env, SECOND_BRAIN_CONFIG: join(temp(), "config.json") }, timeout: 20_000 })
  assert.match(r.stdout + r.stderr, /cloud plan .*Show the account/)
})

test("a key that is not the one in Azure is said in words", async () => {
  const p = pretend()
  made(p)
  writeFileSync(p.memory, JSON.stringify({ ...JSON.parse(readFileSync(p.memory, "utf8")), key: "old" }))
  await assert.rejects(cloud("check", {}, p.tools), /key on this computer is not the one in Azure.*--new --go/)
})

test("an address that is taken is found out before anything is made", async () => {
  const p = pretend({}, { "rest --method post": '{"nameAvailable":false}' }), go = { name: "ana-brain", region: "uksouth", subscription: "sub-1", go: true }
  for (const how of ["plan", "make"]) await assert.rejects(cloud(how, go, p.tools), /Somebody else has the address/)
  assert.deepEqual(p.changes(), [])
  assert.ok(!existsSync(p.memory))
  await assert.rejects(cloud("plan", go, pretend({}, { "version": '{"azure-cli":"2.55.0"}' }).tools), /too old/)
})

test("after a stop, a plan says what may be costing money, and what was deleted by hand can be made again", async () => {
  const half = pretend({}, { "group exists": "true", "group show": '{"tags":{"second-brain":"m"}}' }), go = { name: "x", region: "uksouth", subscription: "sub-1", go: true }
  const name = "x-brain", state = { mark: "m", subscription: "sub-1", tenant: "tenant-1", owner: OWNER, group: `second-brain-${name}`, name, region: "uksouth", key: KEY, clientId: "gone" }
  writeFileSync(half.memory, JSON.stringify(state))
  await cloud("plan", {}, half.tools)
  assert.match(half.said.join("\n"), /not finished.*may be costing money already.*cloud make --name x-brain/s)
  assert.doesNotMatch(half.said.join("\n"), /Nothing has been made/)
  await assert.rejects(cloud("plan", { name: "y-brain" }, half.tools), /not finished.*cloud plan/s)
  // A group with the same name that somebody else made is not called ours, nor is there talk of deleting it.
  const other = pretend({}, { "group exists": "true", "group show": '{"tags":null}' })
  writeFileSync(other.memory, JSON.stringify(state))
  for (const how of ["plan", "make"]) await assert.rejects(cloud(how, { ...go, name }, other.tools), (e: Error) => /did not make it/.test(e.message) && !/elete|costing/.test(e.message))
  const early = pretend()
  await assert.rejects(cloud("make", { ...go, name }, { ...early.tools, az: (...a) => { if (a[0] === "provider") throw new Stop("no"); return early.tools.az(...a) } }), (e: Error) => /Nothing that costs money/.test(e.message) && !/elete/.test(e.message))
  const again = pretend({}, { "ad app list --filter": "0", "ad app list --show-mine": "", "deployment group create": "" })
  writeFileSync(again.memory, JSON.stringify(state))
  await assert.rejects(cloud("make", { ...go, name }, again.tools))
  assert.equal(JSON.parse(readFileSync(again.memory, "utf8")).clientId, "app-1", "a new registration takes the place of the one that is gone")
  const lost = pretend({}, { "ad app list --show-mine": "app-9" })
  await assert.rejects(cloud("make", { ...go, name }, { ...lost.tools, az: (...a) => { if (a[0] === "deployment") throw new Stop("no room"); return lost.tools.az(...a) } }), /no room.*may be costing money.*cloud make --name x-brain/s)
  assert.ok(!lost.asked.some(a => a.join(" ").startsWith("ad app create")), "one that was made before the answer was lost is used")
  assert.ok(lost.asked.some(a => a.join(" ").includes("web.homePageUrl==")), "and it is known by its mark, not by its name")
})

test("the key is copied and never said, and a new one needs --go", async () => {
  let copied = ""
  const p: ReturnType<typeof pretend> = pretend({ copy: t => { copied = t; return true }, fetch: takes(() => p.memory) })
  made(p)
  await cloud("key", {}, p.tools)
  assert.equal(copied, KEY)
  await assert.rejects(cloud("key", { new: true }, p.tools), /--go/)
  await cloud("key", { new: true, go: true }, p.tools)
  assert.notEqual(copied, KEY)
  assert.equal(JSON.parse(readFileSync(p.memory, "utf8")).key, copied)
  assert.deepEqual(p.handed.at(-1), { by: "webapp config appsettings set --settings", text: JSON.stringify({ SECOND_BRAIN_KEY_HASH: hashOf(copied) }) })
  assert.ok(!p.asked.flat().some(a => a.includes(copied) || a.includes(hashOf(copied))))
  assert.ok(![...p.said, ...p.asked.flat()].some(t => t.includes(copied)))
  await assert.rejects(cloud("update", {}, p.tools), /--go/)
})

test("a subscription that could mean something to the command line of Windows never gets there", async () => {
  for (const subscription of ["%PATH%", 'x" & calc & "', "a|b", "a\nb", "-o", "$(id)", "x^y"]) {
    const p = pretend(), asked: string[] = []
    for (const how of ["plan", "make"]) await assert.rejects(cloud(how, { name: "ana-brain", region: "uksouth", subscription, go: true }, { ...p.tools, az: (...a) => { asked.push(...a); return p.tools.az(...a) } }), /--subscription has to be/, subscription)
    assert.ok(!asked.includes(subscription), subscription)
  }
})
