import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js"

const CLI = fileURLToPath(new URL("../src/cli.ts", import.meta.url)), REPO = fileURLToPath(new URL("..", import.meta.url))
const place = () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "brain-"))), env = { ...process.env as Record<string, string>, SECOND_BRAIN_CONFIG: join(root, "config.json") }
  const run = (...args: string[]) => {
    const r = spawnSync(process.execPath, [CLI, ...args], { env, encoding: "utf8", timeout: 30_000 })
    return { code: r.status, said: r.stdout + r.stderr }
  }
  return { root, env, run, notes: join(root, "Notes") }
}

test("an AI tool can add, find, read and change a note, and cannot delete one", async () => {
  const { env, run, notes } = place()
  assert.equal(run("init", notes).code, 0)
  const client = new Client({ name: "test", version: "1" })
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [CLI, "mcp"], env }))
  try {
    const { tools } = await client.listTools()
    assert.deepEqual(tools.map(t => t.name).sort(), ["add_note", "read_note", "search_notes", "update_note"])
    const call = async (name: string, args: Record<string, unknown>) => {
      const r = await client.callTool({ name, arguments: args }) as { isError?: boolean; content: { text: string }[] }
      return { bad: !!r.isError, text: r.content.map(c => c.text).join("\n") }
    }
    const made = JSON.parse((await call("add_note", { title: "Mill hours", text: "Opens at 9", tags: ["supplier"] })).text)
    assert.match((await call("search_notes", { query: "mill" })).text, /Mill hours/)
    const note = JSON.parse((await call("read_note", { id: made.id })).text)
    assert.equal(note.text, "Opens at 9")
    assert.equal((await call("update_note", { id: made.id, text: "Opens at 10", version: note.version })).bad, false)
    const stale = await call("update_note", { id: made.id, text: "Opens at 11", version: note.version })
    assert.ok(stale.bad)
    assert.match(stale.text, /changed since/)
    assert.ok((await call("read_note", { id: "../config.json" })).bad)
    assert.match((await call("search_notes", { query: "" })).text, /Mill hours/)
    assert.match(readFileSync(join(notes, made.id), "utf8"), /Opens at 10/)
  } finally {
    await client.close()
  }
})

test("init keeps notes that are there, and starts an empty folder with one", () => {
  const { run, notes } = place()
  assert.equal(run("init", notes).code, 0)
  assert.ok(readdirSync(notes).includes("Welcome.md"))
  const { run: again, notes: old } = place()
  mkdirSync(old)
  writeFileSync(join(old, "Mine.md"), "mine")
  assert.match(again("init", old).said, /1 note/)
  assert.deepEqual(readdirSync(old), ["Mine.md"])
  assert.equal(readFileSync(join(old, "Mine.md"), "utf8"), "mine")
})

test("notes are never kept inside this project", () => {
  const { run } = place()
  const r = run("init", join(REPO, "my-notes"))
  assert.equal(r.code, 1)
  assert.match(r.said, /outside/)
  assert.ok(!existsSync(join(REPO, "my-notes")))
  for (const command of ["check", "serve", "mcp"]) assert.match(run(command, "--folder", join(REPO, "docs")).said, /outside/, command)
})

test("check proves that a note can be saved and found, and leaves nothing behind", () => {
  const { run, notes } = place()
  run("init", notes)
  const before = readdirSync(notes), r = run("check")
  assert.equal(r.code, 0, r.said)
  assert.match(r.said, /Saved a note, found it and read it back/)
  assert.deepEqual(readdirSync(notes), before)
})

test("check says so when it does not work", { skip: process.platform === "win32" }, () => {
  const { run, notes } = place()
  assert.equal(run("check").code, 1, "no folder chosen yet")
  run("init", notes)
  chmodSync(notes, 0o500)
  const r = run("check")
  chmodSync(notes, 0o700)
  assert.equal(r.code, 1)
  assert.match(r.said, /NOT WORKING/)
})

test("a wrong command explains itself", () => {
  const { run } = place()
  assert.equal(run("dance").code, 1)
  assert.match(run("help").said, /init <folder>/)
  assert.match(run("serve", "--port", "banana").said, /port/)
})
