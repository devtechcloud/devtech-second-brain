import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { test } from "node:test"
import { Brain, type Graph } from "../src/brain.ts"
import { EXAMPLE, STARTERS } from "../src/examples.ts"
import { layout } from "../src/map.ts"

const made = (files: Record<string, string>) => {
  const folder = mkdtempSync(join(tmpdir(), "brain-"))
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, name)), { recursive: true })
    writeFileSync(join(folder, name), text)
  }
  return new Brain(folder)
}
const at = (g: Graph, id: string) => g.dots.findIndex(d => d.id === id)
const joined = (g: Graph) => g.links.map(([a, b]) => `${g.dots[a].id} ${g.dots[b].id}`).sort()

test("links between notes are found once, whichever way they are written", () => {
  const g = made({
    "A.md": "[[B]] [[b|again]] [[B#part]] [c](Sub/C.md) [[A]] ![[photo.png]] [[photo.png]]",
    "B.md": "[[A]] `[[Code]]` ``[[Two]]``\n\n```\n[[Fenced]]\n```\n\n- x\n\n  ```\n  [[In a list]]\n  ```\n\ntext\n\n    [[Indented]]\n\n[web](https://example.com/x.md)",
    "Sub/C.md": "[up](../A.md) [[Nobody]] [gone](Gone.md)",
    "Sub/D.md": "[[nobody]]",
  }).graph()
  assert.deepEqual(joined(g), ["A.md B.md", "A.md Sub/C.md"])
  assert.deepEqual(g.dots[at(g, "A.md")].near.length, 2)
  assert.deepEqual(g.wanted, [{ title: "Nobody", from: [at(g, "Sub/C.md"), at(g, "Sub/D.md")] }])
})

test("a topic is the folder, or the first tag, or that of the notes it is linked with", () => {
  const g = made({
    "People/Mara.md": "x", "Tom.md": "---\ntags: [people, baker]\n---\nx", "Loose.md": "[[Mara]]", "Alone.md": "x",
    "Sam.md": "---\ntags: [people, Baker]\n---\nx",
  }).graph()
  assert.deepEqual(g.topics, [{ name: "People", count: 4 }, { name: "No topic yet", count: 1, group: "none" }])
  assert.equal(g.topics[g.dots[at(g, "Loose.md")].topic].name, "People")
  assert.deepEqual(g.tags.map(t => [t.name.toLowerCase(), t.dots.length]), [["baker", 2]])
})

test("many topics are kept to ten", () => {
  const g = made(Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`T${i % 15}/n${i}.md`, "x"]))).graph()
  assert.equal(g.topics.length, 10)
  assert.equal(g.topics.reduce((n, t) => n + t.count, 0), 30)
  assert.ok(g.dots.every(d => g.topics[d.topic]))
})

test("the key changes only when a note does", () => {
  const brain = made({ "A.md": "x" }), key = brain.key()
  assert.equal(brain.key(), key)
  assert.equal(brain.graph(), brain.graph())
  const note = brain.store.add({ title: "B", text: "y" })
  const second = brain.key()
  assert.notEqual(second, key)
  brain.store.remove(note.id, note.version)
  assert.notEqual(brain.key(), second)
})

test("every note has its own place, inside its topic's slice, for a few notes or thousands", () => {
  for (const count of [0, 1, 7, 300, 4000]) {
    const topics = count > 1 ? [{ name: "A", count: Math.ceil(count * 0.9) }, { name: "B", count: count - Math.ceil(count * 0.9) }] : [{ name: "A", count }]
    const dots = Array.from({ length: count }, (_, i) => ({ id: `${i}`, title: "", topic: i < topics[0].count ? 0 : 1, near: [], updated: new Date() }))
    const l = layout({ key: "", dots, links: [], topics, tags: [], wanted: [] })
    assert.equal(new Set(l.dots.map(s => `${s.angle.toFixed(5)} ${s.radius.toFixed(5)}`)).size, count, `${count} notes`)
    l.dots.forEach((s, i) => {
      const { start, end } = l.sectors[dots[i].topic]
      assert.ok(s.angle >= start && s.angle <= end && s.radius > 0.3 && s.radius < 0.63)
    })
  }
})

test("the starter notes and the example are linked, and every link that should lead somewhere does", () => {
  for (const [notes, waiting] of [[STARTERS, ["My first idea", "People I work with"]], [EXAMPLE, ["Learn to negotiate", "Weekend trial"]]] as const) {
    const brain = made({})
    for (const n of notes) brain.store.add(n)
    const g = brain.graph()
    assert.deepEqual(g.wanted.map(w => w.title).sort(), [...waiting].sort())
    assert.deepEqual(g.dots.filter(d => !d.near.length).map(d => d.title), [])
    assert.ok(g.topics.length > 2)
  }
})
