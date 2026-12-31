#!/usr/bin/env node
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"
import { parseArgs } from "node:util"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js"
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"
import { Brain } from "./brain.ts"
import { cloud, realTools } from "./cloud.ts"
import { EXAMPLE, EXAMPLE_SKILLS, STARTERS } from "./examples.ts"
import { mcpServer } from "./mcp.ts"
import { skillsNow } from "./skills.ts"
import { Stop } from "./stop.ts"
import { startWeb } from "./web.ts"

const HELP = `Your second brain: notes in a folder you own.

  init <folder>         Choose the folder for your notes. Notes already there are kept as they are.
  serve [--port 4321]   Open your notes as a web page, on this computer only.
  demo                  See a made-up law firm's brain. Nothing you do in it is kept.
  mcp                   Connect an AI tool. The tool starts this itself.
  check                 Save a note through the AI connection, find it again, and remove it.
  cloud <command>       Put it in your own Azure account, open to you alone. "cloud help" says more.

Add --folder <folder> to use another folder this once.`

const SELF = fileURLToPath(import.meta.url), PROJECT = realpathSync(join(dirname(SELF), ".."))
const CONFIG = process.env.SECOND_BRAIN_CONFIG ?? join(homedir(), ".config", "second-brain", "config.json")

// On Windows the way to another drive is a whole path, not one that starts with "..".
const inside = (path: string, folder: string) => { const r = relative(folder, path); return r !== ".." && !r.startsWith(".." + sep) && !isAbsolute(r) }

/** Where a path really leads, although its last parts may not exist yet. */
function real(path: string): string {
  try { return realpathSync(path) } catch { return dirname(path) === path ? path : join(real(dirname(path)), relative(dirname(path), path)) }
}

function allowed(folder: string): string {
  if (inside(folder, PROJECT)) throw new Stop("Choose a folder outside this project, so that your notes can never be published with it.")
  return folder
}

function chosen(folder?: string): string {
  if (!folder) {
    try { folder = String(JSON.parse(readFileSync(CONFIG, "utf8")).folder) } catch { throw new Stop("No folder has been chosen yet. Run: init <folder>") }
  }
  if (!statSync(folder, { throwIfNoEntry: false })?.isDirectory()) throw new Stop(`The notes folder is not there: ${folder}`)
  return allowed(realpathSync(folder))
}

function init(given: string): void {
  const folder = allowed(real(resolve(given.replace(/^~(?=$|[\\/])/, homedir()))))
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const { store } = new Brain(folder)
  const count = store.list().length
  if (!count) for (const note of STARTERS) store.add(note)
  mkdirSync(dirname(CONFIG), { recursive: true, mode: 0o700 })
  writeFileSync(CONFIG, JSON.stringify({ folder }, null, 2) + "\n", { mode: 0o600 })
  console.log(`Your notes are in ${folder}. ${count ? `It already had ${count} note${count === 1 ? "" : "s"}, kept as they were.` : `It has ${STARTERS.length} notes to start with, which show how it works.`}`)
}

/** Fill a folder that is thrown away with the example, as if it had been written over some weeks. */
function example(): string {
  const folder = mkdtempSync(join(tmpdir(), "second-brain-demo-")), { store } = new Brain(folder)
  EXAMPLE.forEach((note, i) => {
    const { id } = store.add(note), then = new Date(Date.now() - (i * 32 % EXAMPLE.length) / EXAMPLE.length * 90 * 86_400_000)
    utimesSync(join(folder, id), then, then)
  })
  process.on("exit", () => rmSync(folder, { recursive: true, force: true }))
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => process.exit())
  return folder
}

async function check(folder: string): Promise<void> {
  const word = `check${Date.now().toString(36)}`, client = new Client({ name: "check", version: "0.1.0" })
  const call = async (name: string, args: Record<string, unknown>) => {
    const r = await client.callTool({ name, arguments: args }) as { isError?: boolean; content: { text: string }[] }
    if (r.isError) throw new Error(r.content[0]?.text)
    return JSON.parse(r.content[0].text)
  }
  const left: string[] = []
  try {
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [SELF, "mcp", "--folder", folder], stderr: "ignore" }))
    const { id } = await call("add_note", { title: `Setup ${word}`, text: `A note to test with: ${word}.` })
    left.push(id)
    const found = await call("search_notes", { query: word }) as { id: string }[]
    if (!found.some(f => f.id === id)) throw new Error("The note was saved, but search did not find it.")
    if (!(await call("read_note", { id })).text.includes(word)) throw new Error("The note was saved, but not as it was written.")
  } finally {
    await client.close().catch(() => {})
    for (const id of left) rmSync(join(folder, id), { force: true })
  }
  console.log(`WORKING. Saved a note, found it and read it back through the AI connection, then removed it.\nNotes: ${folder}`)
}

async function main(): Promise<void> {
  const { values, positionals: [command = "help", ...rest] } = parseArgs({ allowPositionals: true, options: { folder: { type: "string" }, port: { type: "string", default: "4321" }, name: { type: "string" }, region: { type: "string" }, subscription: { type: "string" }, go: { type: "boolean" }, new: { type: "boolean" }, help: { type: "boolean", short: "h" } } })
  if (command === "cloud" && rest.length < 2) return cloud(values.help ? "help" : rest[0] ?? "help", values, realTools(join(dirname(CONFIG), "cloud.json")))
  if (command === "help" || values.help) return console.log(HELP)
  if (command === "init" && rest.length === 1) return init(rest[0])
  if (rest.length || !["serve", "demo", "mcp", "check"].includes(command)) throw new Stop(`That is not a command.\n\n${HELP}`)
  if (command === "check") return check(chosen(values.folder)).catch(e => { throw new Stop(`NOT WORKING. ${(e as Error).message}`) })
  const port = Number(values.port)
  if (command !== "mcp" && !(Number.isInteger(port) && port >= 0 && port < 65536)) throw new Stop("The port has to be a number from 0 to 65535.")
  const brain = new Brain(command === "demo" ? example() : chosen(values.folder))
  if (command === "mcp") return mcpServer(brain).connect(new StdioServerTransport())
  const { url } = await startWeb(brain, port, command === "demo" ? { folder: "", skills: () => EXAMPLE_SKILLS } : { folder: brain.store.folder.replace(homedir() + sep, "~" + sep), skills: skillsNow() }).catch(e => { throw e.code === "EADDRINUSE" ? new Stop(`Port ${port} is in use. Your brain may be open already: http://127.0.0.1:${port}/\nOr choose another with --port.`) : e })
  console.log(`${command === "demo" ? "The example" : "Your second brain"} is open at ${url}\nOnly this computer can reach it. Press Control and C to stop.`)
}

try {
  await main()
} catch (e) {
  console.error(e instanceof Stop || String((e as { code?: unknown }).code).startsWith("ERR_PARSE_ARGS") ? (e as Error).message : e)
  process.exitCode = 1
}
