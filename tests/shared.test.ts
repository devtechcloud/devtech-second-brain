import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, readdirSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { Brain } from "../src/brain.ts"

// On GitHub this runs on a shared network disk, like the one in Azure. Elsewhere it runs on an ordinary one.
const where = process.env.SHARED_DISK ?? tmpdir()

test("notes on a shared disk can be added, changed, deleted and put back", () => {
  const brain = new Brain(mkdtempSync(join(where, "brain-")), true), { store } = brain
  const a = store.add({ title: "Mill", text: "one" }), again = store.add({ title: "Mill", text: "other" })
  assert.deepEqual([a.id, again.id], ["Mill.md", "Mill 2.md"])
  const b = store.update(a.id, "two", a.version)
  assert.throws(() => store.update(a.id, "three", a.version), /changed/)
  store.remove(a.id, b.version)
  assert.deepEqual(store.deleted(), ["Mill.md"])
  store.restore(a.id, store.history(a.id)[0], "")
  assert.equal(brain.search("two").length, 1)
  assert.equal(store.bring("Sub/Ana.md", Buffer.from("x"), new Date("2025-01-02")), "new")
  assert.equal(store.bring("Mill.md", Buffer.from("y")), "taken")
  assert.equal(store.file("Sub/Ana.md").changed.getFullYear(), 2025)
  assert.ok(!readdirSync(store.folder).some(f => f.endsWith(".tmp")))
})

test("a large brain on a shared disk answers quickly after the first look", () => {
  const folder = mkdtempSync(join(where, "brain-")), brain = new Brain(folder, true)
  mkdirSync(join(folder, "Many"))
  for (let i = 0; i < 1000; i++) brain.store.bring(`Many/Note ${i}.md`, Buffer.from(`word${i} [[Note ${i + 1}]]`))
  const time = (work: () => unknown) => { const t = performance.now(); work(); return Math.round(performance.now() - t) }
  const first = time(() => brain.graph()), next = time(() => brain.search("word500")), add = time(() => { brain.store.add({ title: "New", text: "x" }); brain.search("x") })
  console.log(`1,000 notes: first look ${first} ms, a search ${next} ms, a new note ${add} ms`)
  assert.ok(next < 200 && add < 2000)
})
