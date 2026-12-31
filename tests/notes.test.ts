import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { NoteError, NoteStore } from "../src/notes.ts"

const folder = () => realpathSync(mkdtempSync(join(tmpdir(), "brain-")))
const refused = (code: string) => (e: unknown) => e instanceof NoteError && e.code === code

test("a note that was added can be read, and is a plain Markdown file", () => {
  const at = folder(), store = new NoteStore(at)
  const made = store.add({ title: "Oven: temperatures", text: "Sourdough at 240", tags: ["bakery", "how to"], source: "a chat" })
  const note = store.read(made.id)
  assert.equal(note.title, "Oven: temperatures")
  assert.equal(note.text, "Sourdough at 240")
  assert.deepEqual(note.tags, ["bakery", "how to"])
  assert.match(readFileSync(join(at, made.id), "utf8"), /^---\ntitle: "Oven: temperatures"\n/)
  assert.deepEqual(store.list().map(n => n.id), [made.id])
})

test("two notes with one title are two files", () => {
  const store = new NoteStore(folder())
  const a = store.add({ title: "Ideas", text: "one" }), b = store.add({ title: "Ideas", text: "two" })
  assert.notEqual(a.id, b.id)
  assert.equal(store.read(a.id).text, "one")
})

test("a title in any language, or with only symbols, makes a file", () => {
  const store = new NoteStore(folder())
  for (const title of ["Año nuevo", "会議メモ", "???", "../../up", "CON", "a".repeat(400)])
    assert.equal(store.read(store.add({ title, text: "x" }).id).title, title)
  assert.throws(() => store.add({ title: "  ", text: "x" }), refused("invalid"))
})

test("a change keeps the earlier version, which can be put back", () => {
  const store = new NoteStore(folder())
  const first = store.add({ title: "Plan", text: "old" })
  const second = store.update(first.id, "new", first.version)
  assert.equal(second.text, "new")
  const [at] = store.history(first.id)
  assert.equal(store.restore(first.id, at, second.version).text, "old")
  assert.equal(store.history(first.id).length, 2, "the text that was replaced is kept too")
})

test("a change made on an old copy is refused", () => {
  const store = new NoteStore(folder())
  const note = store.add({ title: "Plan", text: "one" })
  store.update(note.id, "two", note.version)
  assert.throws(() => store.update(note.id, "three", note.version), refused("changed"))
  assert.throws(() => store.remove(note.id, note.version), refused("changed"))
  assert.equal(store.read(note.id).text, "two")
})

test("a deleted note can be put back", () => {
  const store = new NoteStore(folder())
  const note = store.add({ title: "Plan", text: "keep me" })
  store.remove(note.id, note.version)
  assert.throws(() => store.read(note.id), refused("missing"))
  assert.deepEqual(store.list(), [])
  assert.deepEqual(store.deleted(), [note.id])
  assert.equal(store.restore(note.id, store.history(note.id)[0], "").text, "keep me")
  assert.deepEqual(store.deleted(), [])
})

test("nothing outside the folder, and nothing hidden, can be reached", () => {
  const at = folder(), other = folder(), store = new NoteStore(at)
  writeFileSync(join(other, "secret.md"), "secret")
  symlinkSync(join(other, "secret.md"), join(at, "link.md"))
  symlinkSync(other, join(at, "linked"))
  mkdirSync(join(at, ".obsidian"))
  writeFileSync(join(at, ".obsidian", "x.md"), "x")
  for (const id of ["../secret.md", join(other, "secret.md"), "link.md", "linked/secret.md", ".obsidian/x.md", "a/../../b.md", "x.txt", "", "a\0.md", "..\\b.md"]) {
    assert.throws(() => store.read(id), refused("outside"), id)
    assert.throws(() => store.update(id, "x", "x"), refused("outside"), id)
    assert.throws(() => store.restore(id, "2026-01-01T00-00-00-000Z", ""), refused("outside"), id)
  }
  assert.deepEqual(store.list(), [])
  assert.equal(readFileSync(join(other, "secret.md"), "utf8"), "secret")
  const note = store.add({ title: "Plan", text: "x" })
  assert.throws(() => store.restore(note.id, "../../x", note.version), refused("missing"))
})

test("notes that were already there keep their own headings", () => {
  const at = folder(), store = new NoteStore(at)
  mkdirSync(join(at, "People"))
  writeFileSync(join(at, "People", "Mara Finch.md"), "---\naliases:\n  - Mara\ntags: [baker, friend]\nrating: 5\n---\n\nLikes rye.\n")
  writeFileSync(join(at, "Loose.md"), "# A heading\r\n\r\nText\r\n")
  writeFileSync(join(at, "Block.md"), "---\ntags:\n  - one\n  - \"two\"\n---\nx")
  const mara = store.read("People/Mara Finch.md")
  assert.equal(mara.title, "Mara Finch")
  assert.deepEqual(mara.tags, ["baker", "friend"])
  assert.equal(store.read("Loose.md").title, "A heading")
  assert.deepEqual(store.read("Block.md").tags, ["one", "two"])
  store.update(mara.id, "Likes rye and spelt.", mara.version)
  assert.equal(readFileSync(join(at, mara.id), "utf8"), "---\naliases:\n  - Mara\ntags: [baker, friend]\nrating: 5\n---\n\nLikes rye and spelt.\n")
})

test("a write leaves no half-made file behind", () => {
  const at = folder(), store = new NoteStore(at)
  const note = store.add({ title: "Plan", text: "x" })
  store.update(note.id, "y", note.version)
  assert.deepEqual(readdirSync(at).sort(), [".history", note.id].sort())
  assert.ok(!existsSync(join(at, ".tmp")))
})

test("history that is a link to somewhere else is neither written nor read", () => {
  const at = folder(), other = folder(), store = new NoteStore(at)
  const note = store.add({ title: "Plan", text: "private" })
  symlinkSync(other, join(at, ".history"))
  assert.throws(() => store.update(note.id, "new", note.version), refused("outside"))
  assert.throws(() => store.remove(note.id, note.version), refused("outside"))
  assert.deepEqual(readdirSync(other), [])
  assert.equal(store.read(note.id).text, "private")

  const place = folder(), second = new NoteStore(place), stamp = "2026-01-01T00-00-00-000Z"
  const plan = second.add({ title: "Plan", text: "x" })
  mkdirSync(join(place, ".history", plan.id), { recursive: true })
  writeFileSync(join(other, "secret"), "secret")
  symlinkSync(join(other, "secret"), join(place, ".history", plan.id, `${stamp}.md`))
  assert.deepEqual(second.history(plan.id), [])
  assert.throws(() => second.earlier(plan.id, stamp), refused("missing"))
})

test("two programs writing to one note at once lose nothing", async () => {
  const at = folder(), store = new NoteStore(at)
  const { id } = store.add({ title: "Log", text: "start" })
  const code = `import { NoteStore } from ${JSON.stringify(new URL("../src/notes.ts", import.meta.url).href)}
    const [at, id, me] = process.argv.slice(1), store = new NoteStore(at)
    for (let n = 0; n < 25;) { const note = store.read(id); try { store.update(id, note.text + "\\n" + me + n, note.version); n++ } catch (e) { if (e.code !== "changed") throw e } }`
  const codes = await Promise.all(["a", "b", "c", "d"].map(me => new Promise(done =>
    spawn(process.execPath, ["--input-type=module", "-e", code, at, id, me], { stdio: ["ignore", "ignore", "inherit"] }).on("exit", done))))
  assert.deepEqual(codes, [0, 0, 0, 0])
  assert.equal(new Set(store.read(id).text.split("\n")).size, 101)
})

test("putting an old version back is refused if the note has changed since", () => {
  const store = new NoteStore(folder())
  const one = store.add({ title: "Plan", text: "one" }), two = store.update(one.id, "two", one.version), [at] = store.history(one.id)
  store.update(one.id, "three", two.version)
  assert.throws(() => store.restore(one.id, at, two.version), refused("changed"))
  assert.throws(() => store.restore(one.id, at, ""), refused("changed"))
  assert.equal(store.read(one.id).text, "three")
})

test("indentation and line endings are kept", () => {
  const at = folder(), store = new NoteStore(at)
  const note = store.add({ title: "Code", text: "\n    indented code\n\ntext\n" })
  assert.equal(note.text, "    indented code\n\ntext")
  assert.equal(store.update(note.id, "    other code", note.version).text, "    other code")
  writeFileSync(join(at, "Windows.md"), "one\r\ntwo\r\n")
  store.update("Windows.md", "one\nthree", store.read("Windows.md").version)
  assert.equal(readFileSync(join(at, "Windows.md"), "utf8"), "one\r\nthree\r\n")
})

test("a stray file in the history is not a deleted note", () => {
  const at = folder(), store = new NoteStore(at)
  mkdirSync(join(at, ".history", "Gone.md"), { recursive: true })
  writeFileSync(join(at, ".history", "Gone.md", ".DS_Store"), "x")
  writeFileSync(join(at, ".history", "Gone.md", "2026-99-99T99-99-99-000Z.md"), "x")
  writeFileSync(join(at, ".history", "Gone.md", "2026-02-31T00-00-00-000Z.md"), "x")
  assert.deepEqual(store.deleted(), [])
})
