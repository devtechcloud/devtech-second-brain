import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { request } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, test } from "node:test"
import { Brain } from "../src/brain.ts"
import { startWeb } from "../src/web.ts"

const brain = new Brain(mkdtempSync(join(tmpdir(), "brain-")))
// Several tests link to this one.
brain.store.add({ title: "Mara Finch", text: "Baker" })
const web = await startWeb(brain, 0)
after(() => web.close())

type Answer = { status: number; body: string; headers: Record<string, unknown> }
/** A form says which folder it was opened for, as every form on the page does. */
const folder = /name="folder" value="(\w{16})"/.exec(await (await fetch(`${web.url}new`)).text())![1]
const ask = (path: string, form?: Record<string, string | undefined>, headers: Record<string, string> = {}) => new Promise<Answer>((done, fail) => {
  const { port, origin } = new URL(web.url)
  const r = request({ host: "127.0.0.1", port, path, method: form ? "POST" : "GET",
    headers: { ...form ? { origin, "content-type": "application/x-www-form-urlencoded" } : {}, ...headers } }, res => {
    let body = ""
    res.setEncoding("utf8").on("data", d => body += d).on("end", () => done({ status: res.statusCode!, body, headers: res.headers }))
  })
  r.on("error", fail).end(form && new URLSearchParams(Object.entries({ folder, ...form }).flatMap(([k, v]) => v === undefined ? [] : [[k, v]])).toString())
})
const at = (id: string) => `/note?id=${encodeURIComponent(id)}`

test("search and read", async () => {
  const { id } = brain.store.add({ title: "Oven", text: "Sourdough at **240**", tags: ["bakery"] })
  const home = await ask("/")
  assert.equal(home.status, 200)
  assert.match(home.body, /Oven/)
  assert.match((await ask("/?q=sourdough")).body, /<mark>Sourdough<\/mark>/)
  assert.match((await ask("/?q=giraffe")).body, /Nothing found/)
  assert.match((await ask(at(id))).body, /<strong>240<\/strong>/)
  assert.equal((await ask(at("nothing.md"))).status, 404)
  assert.equal((await ask(at("../x.md"))).status, 404)
  assert.equal((await ask("/nowhere")).status, 404)
})

test("add, change, delete and put back", async () => {
  const made = await ask("/new", { title: "Mill", text: "Opens at 9", tags: "supplier, flour" })
  assert.equal(made.status, 303)
  const where = made.headers.location as string, id = new URL(where, web.url).searchParams.get("id")!
  assert.deepEqual(brain.store.read(id).tags, ["supplier", "flour"])
  assert.equal((await ask("/edit", { id, text: "Opens at 10", version: brain.store.read(id).version })).status, 303)
  assert.match((await ask(where)).body, /Opens at 10/)
  const [old] = brain.store.history(id)
  assert.match((await ask(`/earlier?id=${encodeURIComponent(id)}&at=${old}`)).body, /Opens at 9/)
  assert.equal((await ask("/delete", { id, version: brain.store.read(id).version })).status, 303)
  assert.equal((await ask(where)).status, 404)
  assert.match((await ask("/deleted")).body, /Mill/)
  assert.equal((await ask("/restore", { id, at: brain.store.history(id)[0], version: "" })).status, 303)
  assert.match((await ask(where)).body, /Opens at 10/)
  const empty = await ask("/new", { title: " ", text: "kept text", tags: "" })
  assert.equal(empty.status, 400)
  assert.match(empty.body, /kept text/)
})

test("a stale change is refused, and what was typed is still there", async () => {
  const note = brain.store.add({ title: "Plan", text: "one" })
  brain.store.update(note.id, "two, from elsewhere", note.version)
  const no = await ask("/edit", { id: note.id, text: "three <typed>", version: note.version })
  assert.equal(no.status, 409)
  assert.match(no.body, /three &lt;typed&gt;/)
  assert.match(no.body, /two, from elsewhere/)
  assert.equal(brain.store.read(note.id).text, "two, from elsewhere")
})

test("putting a version back is refused when the note changed after the page opened", async () => {
  const { id, version } = brain.store.add({ title: "Rota", text: "one" }), two = brain.store.update(id, "two", version)
  const [old] = brain.store.history(id), page = await ask(`/earlier?id=${encodeURIComponent(id)}&at=${old}`)
  assert.match(page.body, new RegExp(`name="version" value="${two.version}"`))
  brain.store.update(id, "three", two.version)
  assert.equal((await ask("/restore", { id, at: old, version: two.version })).status, 409)
  assert.equal(brain.store.read(id).text, "three")
})

test("a note cannot run anything or call out", async () => {
  const bad = `<script>alert(1)</script> <img src=x onerror=alert(1)> [x](javascript:alert(1)) ![p](https://example.com/spy.png)`
  const { id } = brain.store.add({ title: "<script>alert(2)</script>", text: bad, tags: ["<b>"] })
  for (const path of [at(id), "/", "/?q=alert", `/edit?id=${encodeURIComponent(id)}`]) {
    const { body, headers } = await ask(path)
    assert.doesNotMatch(body.replace(/<script src="\/app\.js\?v=\w+" defer><\/script>/, ""), /<script|<img|href="javascript:|<b>| on\w+="/i, path)
    assert.match(String(headers["content-security-policy"]), /default-src 'none'/)
    assert.doesNotMatch(String(headers["content-security-policy"]), /unsafe|https?:|\*/)
    assert.match(String(headers["content-security-policy"]), /script-src 'self'/)
    assert.equal(headers["cache-control"], "no-store")
  }
})

test("a preview leaves out the Markdown marks", async () => {
  brain.store.add({ title: "Marks", text: "> quoted **quokka** [site](https://example.com)\n\n| A | B |\n|---|---|\n| [[Mara]] | `x` |" })
  const { body } = await ask("/?q=quokka")
  assert.match(body, />quoted <mark>quokka<\/mark> site/)
  assert.doesNotMatch(body.slice(body.indexOf('id="panel"')), /\*\*|\|---|\[\[/)
})

test("a new line in a note stays a new line", async () => {
  const { id } = brain.store.add({ title: "Lines", text: "Flour\nButter" })
  assert.match((await ask(at(id))).body, /<p>Flour<br>\s*Butter<\/p>/)
})

test("links between notes work, and an unknown one offers to make it", async () => {
  const { id } = brain.store.add({ title: "Links", text: "[[Mara Finch]] [[mara finch|her]] [[Nobody Yet]] `[[code]]`" })
  const { body } = await ask(at(id))
  assert.match(body, /<a href="\/note\?id=Mara%20Finch\.md">Mara Finch<\/a>/)
  assert.match(body, /<a href="\/note\?id=Mara%20Finch\.md">her<\/a>/)
  assert.match(body, /href="\/new\?title=Nobody%20Yet"/)
  assert.match(body, /<code>\[\[code\]\]<\/code>/)
})

test("a link to a file opens the note, and a mention of a file is not a website", async () => {
  mkdirSync(join(brain.store.folder, "Sub"))
  writeFileSync(join(brain.store.folder, "Sub", "Deep one.md"), "[up](../Mara%20Finch.md) [side](Nowhere.md) see notes.md")
  const { id } = brain.store.add({ title: "Files", text: "[deep](Sub/Deep%20one.md)" })
  assert.match((await ask(at(id))).body, /href="\/note\?id=Sub%2FDeep%20one\.md">deep</)
  const { body } = await ask(at("Sub/Deep one.md"))
  assert.match(body, /href="\/note\?id=Mara%20Finch\.md">up</)
  // This page makes new notes in the main folder, where that link would never find one.
  assert.match(body, /<a class="unmade" title="There is no such file">side</)
  assert.match((await ask(at(brain.store.add({ title: "Beside", text: "[x](Nowhere.md)" }).id))).body, /href="\/new\?title=Nowhere"/)
  assert.doesNotMatch(body, /http:\/\/notes\.md/)
})

test("a folder named like one of our own groups is still its own topic", async () => {
  mkdirSync(join(brain.store.folder, "No topic yet"))
  writeFileSync(join(brain.store.folder, "No topic yet", "Clash.md"), "x")
  const { id } = brain.store.add({ title: "Topicless", text: "x" })
  const own = (await ask("/?topic=No%20topic%20yet")).body, group = (await ask("/?show=none")).body
  const lit = (b: string) => /data-lit="([^"]*)"/.exec(b)![1].split(" ").map(n => brain.graph().dots[Number(n)].id)
  assert.deepEqual(lit(own), ["No topic yet/Clash.md"])
  assert.ok(lit(group).includes(id) && !lit(group).includes("No topic yet/Clash.md"))
})

test("a draft is not saved into another folder without asking", async () => {
  const before = brain.store.list().length, form = { title: "Draft", text: "for elsewhere", tags: "", folder: "0123456789abcdef" }
  const no = await ask("/new", form)
  assert.equal(no.status, 409)
  assert.match(no.body, /for elsewhere/)
  assert.equal(brain.store.list().length, before)
  assert.equal((await ask("/new", { ...form, folder: /name="folder" value="(\w+)"/.exec(no.body)![1] })).status, 303)
})

test("other websites can neither read nor write", async () => {
  const count = brain.store.list().length, form = { title: "Planted", text: "x", tags: "" }
  assert.equal((await ask("/", undefined, { host: "evil.example" })).status, 403)
  assert.equal((await ask("/", undefined, { host: "evil.example:" + new URL(web.url).port })).status, 403)
  for (const origin of ["https://evil.example", "null", ""]) assert.equal((await ask("/new", form, { origin })).status, 403, origin)
  assert.equal(brain.store.list().length, count)
})

test("a huge form is refused", async () => {
  assert.equal((await ask("/new", { title: "Big", text: "x".repeat(6_000_000), tags: "" })).status, 413)
})

test("the map shows every note, its topic and its links, and lights up what the panel is about", async () => {
  const mill = brain.store.add({ title: "Water mill", text: "By the [[Weir pool]]", tags: ["Places"] }), weir = brain.store.add({ title: "Weir pool", text: "Deep", tags: ["Places"] })
  const { body } = await ask("/"), n = (id: string) => brain.graph().dots.findIndex(d => d.id === id)
  assert.equal(body.match(/<g class="dots"[^>]*>.*<\/g>/)![0].match(/<a /g)!.length, brain.store.list().length)
  const [a, b] = [n(mill.id), n(weir.id)].sort((x, y) => x - y)
  assert.match(body, new RegExp(`data-a="${a}" data-b="${b}"`))
  assert.match(body, /<textPath[^>]*>Places</)
  assert.match((await ask("/?topic=places")).body, new RegExp(`data-lit="${a} ${b}"`))
  assert.match((await ask("/?tag=PLACES")).body, new RegExp(`data-lit="${a} ${b}"`))
  assert.match((await ask(at(mill.id))).body, new RegExp(`data-focus="${n(mill.id)}"`))
  assert.match((await ask(at(mill.id))).body, /Linked with 1 note</)
  assert.match((await ask("/?show=loose")).body, /Not linked yet/)
  assert.match((await ask("/?show=wanted")).body, /Nobody Yet/)
})

test("the browser is sent the map again only when a note has changed", async () => {
  const key = (await ask("/key")).body, build = /data-build="(\w+)"/.exec((await ask("/")).body)![1]
  const same = await ask("/", undefined, { "x-map": key, "x-build": build }), old = await ask("/", undefined, { "x-map": "old", "x-build": build })
  assert.doesNotMatch(same.body, /<svg id="map"|<html/)
  assert.match(same.body, /id="side"[^]*id="panel"/)
  assert.match(old.body, /<svg id="map"/)
  brain.store.add({ title: "New since", text: "x" })
  assert.notEqual((await ask("/key")).body, key)
})

test("an empty brain says how to begin", async () => {
  const empty = await startWeb(new Brain(mkdtempSync(join(tmpdir(), "brain-"))), 0)
  try { assert.match(await (await fetch(empty.url)).text(), /Your map starts here/) } finally { await empty.close() }
})

test("somebody at another address learns nothing about the notes", async () => {
  const { body } = await ask("/", undefined, { host: "evil.example" })
  assert.doesNotMatch(body, /Oven|brain-|<svg/)
})

test("a note has one main heading, and its own headings sit below it", async () => {
  const { id } = brain.store.add({ title: "Headed", text: "Intro\n\n# Large\n\n###### Small" }), { body } = await ask(at(id))
  assert.equal(body.match(/<h1/g)!.length, 1)
  assert.match(body, /<h2>Large<\/h2>\s*<h6>Small<\/h6>/)
  assert.match(body, /<main id="panel"/)
})

test("a checklist looks like one", async () => {
  const { id } = brain.store.add({ title: "Shopping", text: "- [ ] flour\n- [x] salt\n- [other] <b>" }), { body } = await ask(at(id))
  assert.match(body, /<li class="task"><span class="box"[^>]*><\/span>flour/)
  assert.match(body, /aria-label="Done">✓<\/span>salt/)
  assert.match(body, /<li>\[other\] &lt;b&gt;/)
})

test("a link finds a title with a # in it, and still finds a heading", async () => {
  const sharp = brain.store.add({ title: "C# tips", text: "x" }), plain = brain.store.add({ title: "F#minor", text: "x" })
  const { id } = brain.store.add({ title: "Sharps", text: "[[C# tips]] [[F#minor]] [[Mara Finch#Phone]] [[D# later]]" }), { body } = await ask(at(id))
  const link = (n: string, text: string) => assert.ok(body.includes(`<a href="${at(n)}">${text}</a>`), text)
  link(sharp.id, "C# tips")
  link(plain.id, "F#minor")
  link("Mara Finch.md", "Mara Finch › Phone")
  assert.match(body, /href="\/new\?title=D%23%20later"[^>]*>D# later</)
  const g = brain.graph()
  assert.ok(g.dots[g.dots.findIndex(d => d.id === id)].near.includes(g.dots.findIndex(d => d.id === sharp.id)))
})

test("a note deleted during an edit keeps its title and tags, and a refusal leads back to the note", async () => {
  const lost = brain.store.add({ title: 'Why "prices" rose?', text: "x", tags: ["money", "bakery"] }), form = (await ask(at(lost.id).replace("note", "edit"))).body
  assert.match(form, /name="title" value="Why &quot;prices&quot; rose\?"/)
  brain.store.remove(lost.id, lost.version)
  const { body } = await ask("/edit", { id: lost.id, version: lost.version, text: "mine", title: lost.title, tags: "money, bakery" })
  assert.match(body, /value="Why &quot;prices&quot; rose\?"[^]*value="money, bakery"/)
  assert.match(body, /data-unsaved/)
  const kept = brain.store.add({ title: "Kept", text: "x" })
  const refused = await ask("/delete", { id: kept.id, version: "0".repeat(kept.version.length) })
  assert.equal(refused.status, 409)
  assert.ok(refused.body.includes(`<p data-keep><a href="${at(kept.id)}"`))
})

test("the skills of an AI tool are on the map, in the list and on a page of their own", async () => {
  const site = await startWeb(brain, 0, { skills: () => [{ name: "plan-<b>", about: "Plans & more" }] })
  try {
    const open = async (path: string) => (await fetch(site.url.slice(0, -1) + path)).text()
    assert.match(await open("/"), /data-s="plan-&lt;b&gt;"/)
    assert.match(await open("/?show=skills"), /1 your AI tools can use/)
    assert.match(await open("/skill?name=plan-%3Cb%3E"), /<h1 tabindex="-1">plan-&lt;b&gt;<\/h1>[^]*Plans &amp; more/)
    assert.equal((await fetch(site.url + "skill?name=none")).status, 404)
  } finally { await site.close() }
  assert.doesNotMatch((await ask("/")).body, /show=skills/)
})

test("notes changed this week are on the clock ring", async () => {
  const { id } = brain.store.add({ title: "Just now", text: "x", tags: ["Clocked"] })
  assert.match((await ask("/")).body, new RegExp(`<g class="clocks"[^]*href="/note\\?id=${encodeURIComponent(id)}"[^]*class="centre"`))
})

test("a tab from before an update is told to refresh, and never gets half of the new page", async () => {
  for (const build of [{}, { "x-build": "before" }] as Record<string, string>[]) {
    const { status, body } = await ask("/", undefined, { "x-map": "old", ...build })
    assert.equal(status, 409)
    assert.match(body, /^<main id="panel"[^]*Refresh this page/)
    assert.doesNotMatch(body, /<svg|id="side"/)
  }
})

test("a form opened for one folder changes nothing in another", async () => {
  const { id, version } = brain.store.add({ title: "Same in both", text: "as it was" }), elsewhere = { folder: "0123456789abcdef" }
  assert.match((await ask(`/edit?id=${encodeURIComponent(id)}`)).body, /action="\/edit"><input type="hidden" name="folder" value="\w{16}">/)
  const edit = await ask("/edit", { id, version, title: "Same in both", text: "typed here", tags: "", ...elsewhere })
  assert.equal(edit.status, 409)
  assert.match(edit.body, /typed here/)
  assert.equal((await ask("/delete", { id, version, ...elsewhere })).status, 409)
  // A page from before forms said so may be for any folder.
  for (const path of ["/edit", "/delete", "/restore", "/new"]) assert.equal((await ask(path, { id, version, title: "Same in both", text: "typed here", tags: "", at: "", folder: undefined })).status, 409, path)
  // An empty title is no way round it.
  assert.match((await ask("/new", { title: " ", text: "x", tags: "", ...elsewhere })).body, /Another folder/)
  assert.equal(brain.store.read(id).text, "as it was")
})

test("the map is drawn again when a skill is added or a note is no longer new", async t => {
  let skills = [{ name: "one", about: "" }]
  const own = new Brain(mkdtempSync(join(tmpdir(), "brain-"))), site = await startWeb(own, 0, { skills: () => skills })
  try {
    own.store.add({ title: "This week", text: "x" })
    const key = async () => (await fetch(`${site.url}key`)).text(), first = await key()
    assert.equal(await key(), first)
    skills = [...skills, { name: "two", about: "" }]
    const second = await key(), notes = own.key(), clocks = async () => /<g class="clocks"[^]*?<\/g>\n?<a class="centre"/.exec(await (await fetch(site.url)).text())![0]
    assert.match(await clocks(), /This week/)
    assert.notEqual(second, first)
    // Only time passes. The note stays as it is.
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 9 * 86_400_000 })
    assert.equal(own.key(), notes)
    assert.doesNotMatch(await clocks(), /This week/)
    const third = await key()
    assert.notEqual(third, second)
    // The list says Today and Yesterday, so it is a new page at midnight, whatever is on the map.
    t.mock.timers.setTime(Date.now() + 86_400_000)
    assert.notEqual(await key(), third)
  } finally { await site.close() }
})

test("a link to a heading finds a title that has a # in it", async () => {
  const { id } = brain.store.add({ title: "C# bb", text: "x" }), plain = brain.store.add({ title: "Plain target", text: "x" }), from = brain.store.add({ title: "Sharp links", text: "[[C# bb]] [[C# bb#Head]] [[Plain target#Early#Late]]" })
  const { body } = await ask(at(from.id)), text = /<article[^]*?<\/article>/.exec(body)?.[0] ?? assert.fail("no text")
  assert.deepEqual([...text.matchAll(/<a[^>]*href="([^"]*)"[^>]*>([^<]*)</g)].map(m => [m[1], m[2]]), [[at(id), "C# bb"], [at(id), "C# bb › Head"], [at(plain.id), "Plain target › Early#Late"]])
})

test("a link to a heading in the same note is its words, and nothing is waiting to be written for it", async () => {
  const { id } = brain.store.add({ title: "Own headings", text: "see [[#Local]] and [[#Other|that]]" }), { body } = await ask(at(id))
  assert.match(body, /see <a>Local<\/a> and <a>that<\/a>/)
  assert.ok(!brain.graph().wanted.some(w => !w.title || w.title.includes("Local")))
})

test("a refused delete says that nothing was deleted", async () => {
  const { id, version } = brain.store.add({ title: "Still here", text: "one" })
  brain.store.update(id, "two", version)
  const { status, body } = await ask("/delete", { id, version })
  assert.equal(status, 409)
  assert.match(body, /so it has not been deleted/)
})

test("a note with very many headings does not stop the others", () => {
  const own = new Brain(mkdtempSync(join(tmpdir(), "brain-")))
  own.store.add({ title: "Many", text: `[[Other]]\n${"# a\n".repeat(100_000)}` })
  own.store.add({ title: "Other", text: "still found" })
  assert.equal(own.search("still found")[0].title, "Other")
})
