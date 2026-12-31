import assert from "node:assert/strict"
import { chmodSync, mkdirSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { Brain } from "../src/brain.ts"

const made = () => {
  const folder = mkdtempSync(join(tmpdir(), "brain-")), brain = new Brain(folder)
  const add = (title: string, text: string, tags?: string[]) => brain.store.add({ title, text, tags }).id
  return { folder, brain, add, find: (q: string) => brain.search(q).map(h => h.title) }
}

test("finds by title, text, tag and the start of a word", () => {
  const { add, find } = made()
  add("Oven", "Sourdough bakes at 240 degrees", ["bakery"])
  add("Bike", "Chain needs oil")
  for (const q of ["oven", "sourdough", "bakery", "sourd", "240 sourdough"]) assert.deepEqual(find(q), ["Oven"], q)
  assert.deepEqual(find("giraffe"), [])
})

test("a match in the title comes first", () => {
  const { add, find } = made()
  add("Shopping", "flour flour flour and more flour")
  add("Flour", "Order from the mill")
  assert.equal(find("flour")[0], "Flour")
})

test("a question still finds the note when some of its words are not there", () => {
  const { add, find } = made()
  add("Launch", "We launch on Tuesday")
  assert.deepEqual(find("when did we decide to launch?"), ["Launch"])
})

test("accents, symbols and languages without spaces", () => {
  const { add, find } = made()
  add("Café", "Meet at the crème place")
  add("会議", "来週の火曜日に東京で会議をします")
  add("Code", "Use C++ and a \"quoted\" name, 100% sure_thing")
  assert.deepEqual(find("cafe creme"), ["Café"])
  assert.deepEqual(find("東京"), ["会議"])
  add("東京", "短い")
  add("旅", "来週東京に行く、会議もある")
  assert.deepEqual(find("東京").sort(), ["会議", "旅", "東京"].sort())
  for (const q of ["東京？", "【東京】", "東京…", "“東京”?"]) assert.deepEqual(find(q).sort(), ["会議", "旅", "東京"].sort(), q)
  for (const q of ["東京 行く", "東京,行く"]) assert.deepEqual(find(q), ["旅"], q)
  assert.deepEqual(find("C++"), ["Code"])
  assert.deepEqual(find("100%"), ["Code"])
  add("割引", "東京は100%返金、C#で")
  add("値段", "東京は100円、Cで")
  add("気温", "東京は -7 度、.NET")
  add("件数", "東京は 7 件、NET")
  assert.deepEqual([find("東京 -7"), find("東京 .NET")], [["気温"], ["気温"]])
  add("版", "東京 1.5")
  add("章", "東京 1 5")
  assert.deepEqual([find("東京 100%"), find("東京 C#"), find("東京 1.5")], [["割引"], ["割引"], ["版"]])
  for (const q of ['"', "'", "* OR", "NEAR(", "a:b", "(", "-", "\\", "%", "", "   "]) assert.ok(Array.isArray(find(q)), q)
})

test("the snippet marks what matched", () => {
  const { brain, add } = made()
  add("Oven", "Sourdough bakes at 240 degrees")
  assert.match(brain.search("bakes")[0].snippet, /\u0001bakes\u0002/)
})

test("sees what another program adds, changes and deletes", async t => {
  const { folder, find } = made()
  const file = join(folder, "Other.md")
  writeFileSync(file, "zebra")
  assert.deepEqual(find("zebra"), ["Other"])
  writeFileSync(file, "a longer text on llamas")
  assert.deepEqual([find("zebra"), find("llamas")], [[], ["Other"]])
  // Ten seconds on, the files count as settled, so only what is known about a file can show that it changed.
  const now = Date.now
  t.mock.method(Date, "now", () => now() + 10_000)
  const then = new Date(2026, 0, 1)
  utimesSync(file, then, then)
  const before = statSync(file)
  assert.deepEqual(find("llamas"), ["Other"])
  // Disks keep time in steps: about 16 ms on Windows, up to 2 seconds elsewhere.
  for (let i = 0; i < 60 && statSync(file).ctimeMs === before.ctimeMs; i++) {
    await new Promise(done => setTimeout(done, 50))
    writeFileSync(file, "a longer text on camels")
    utimesSync(file, then, then)
  }
  if (statSync(file).ctimeMs === before.ctimeMs) return t.skip("this disk does not say when a file was changed")
  assert.deepEqual([statSync(file).size, statSync(file).mtimeMs], [before.size, before.mtimeMs])
  assert.deepEqual([find("llamas"), find("camels")], [[], ["Other"]], "same size and time, other words")
  rmSync(file)
  assert.deepEqual(find("camels"), [])
})

test("words without spaces between them are found on both sides of a colon or a full stop", () => {
  const { add, find } = made()
  add("Meeting", "来週東京で会議をします")
  add("Refund", "来週は東京のサーバーで100%返金")
  for (const q of ["東京,100%", "東京(100%)", "100%(東京)", "サーバー(東京)", "東京[サーバー]返金"]) assert.deepEqual(find(q), ["Refund"], q)
  for (const q of ["東京(会議)", "東京-会議", "東京—会議", "東京“会議”", '東京"会議"']) assert.deepEqual(find(q), ["Meeting"], q)
  add("Version", "Runs on .NET and 1.5")
  assert.deepEqual([find("東京:会議"), find("東京.会議"), find("東京/会議")], [["Meeting"], ["Meeting"], ["Meeting"]])
  assert.deepEqual([find(".NET"), find("1.5")], [["Version"], ["Version"]])
})

test("newest first, and a link finds its note by title or file name", () => {
  const { folder, brain, add } = made()
  const id = add("Mara: baker", "x")
  writeFileSync(join(folder, "plain.md"), "# A heading\n")
  utimesSync(join(folder, id), new Date(2026, 0, 1), new Date(2026, 0, 1))
  utimesSync(join(folder, "plain.md"), new Date(2026, 0, 2), new Date(2026, 0, 2))
  assert.deepEqual(brain.recent().map(h => h.id), ["plain.md", id])
  assert.deepEqual(brain.recent(1).map(h => h.id), ["plain.md"])
  const resolve = brain.links()
  assert.equal(resolve("mara: BAKER"), id)
  assert.equal(resolve("plain"), "plain.md")
  assert.equal(resolve("nobody"), undefined)
})

test("a file or folder that cannot be read does not hide the others", { skip: process.platform === "win32" || process.getuid?.() === 0 }, () => {
  const { folder, find, add } = made()
  add("Oven", "bread")
  writeFileSync(join(folder, "Locked.md"), "bread", { mode: 0o000 })
  mkdirSync(join(folder, "Shut"), { mode: 0o000 })
  mkdirSync(join(folder, "Listed"))
  writeFileSync(join(folder, "Listed", "In.md"), "bread")
  chmodSync(join(folder, "Listed"), 0o400)
  try { assert.deepEqual(find("bread"), ["Oven"]) } finally { for (const f of ["Shut", "Listed"]) chmodSync(join(folder, f), 0o700) }
})
