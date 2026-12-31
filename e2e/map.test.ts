// Drives the real page in Chrome: npm run e2e
/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
import assert from "node:assert/strict"
import { after, before, test } from "node:test"
import { type Page, Site, becomes, heading } from "./site.ts"

const site = new Site(), { brain } = site, visit = site.visit.bind(site)
before(() => site.open())
after(() => site.close())

type Spot = { x: number; y: number }
const dotAt = (page: Page, title: string): Promise<Spot> => page.evaluate(t => { const b = document.querySelector(`.dots a[aria-label="${t}"] circle`)!.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 } }, title)
const across = (page: Page) => page.evaluate(() => (document.querySelector("#map") as SVGSVGElement).viewBox.baseVal.width)
const names = (page: Page) => page.locator(".names text").allTextContents()
const far = (a: Spot, b: Spot) => Math.hypot(a.x - b.x, a.y - b.y)

test("a tab left open through an update takes the whole new page", async () => {
  const page = await site.browser.newPage()
  let first = true
  await page.route(site.base + "/", async route => {
    const answer = await route.fetch(), body = await answer.text()
    await route.fulfill({ response: answer, body: first ? body.replace(/data-build="\w+"/, 'data-build="before"').replace(/<link rel="stylesheet"[^>]*>/, "") : body })
    first = false
  })
  await page.goto(site.base + "/")
  await page.locator('#side a:has-text("Contracts")').evaluate(a => (a as HTMLElement).click())
  await page.waitForFunction(() => document.documentElement.dataset.build !== "before" && document.querySelector("#panel h1")?.textContent === "Contracts", null, { timeout: 7000 })
  assert.equal(await page.evaluate(() => document.querySelector("#side .icon")!.getBoundingClientRect().width), 16)
  await page.close()
})

test("the wheel zooms to the pointer, and names appear as there is room", () => visit("desktop", "/", async page => {
  const at = await dotAt(page, "Contract 210"), whole = await across(page)
  assert.deepEqual(await names(page), [])
  await page.mouse.move(at.x, at.y)
  for (let i = 0; i < 8; i++) await page.mouse.wheel(0, -100)
  await page.waitForTimeout(100)
  assert.ok(await across(page) < whole / 2)
  assert.ok(far(at, await dotAt(page, "Contract 210")) < 6, "what is under the pointer stays there")
  await page.mouse.move(5, 5)
  assert.ok((await names(page)).length > 5)
  const over = await page.evaluate(() => { const all = [...document.querySelectorAll(".names text")].map(e => e.getBoundingClientRect()); return all.flatMap((a, i) => all.slice(i + 1).filter(b => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 3 && b.top < a.bottom - 3)).length })
  assert.equal(over, 0, "names on top of each other")
  await page.locator('[data-zoom="all"]').click()
  assert.equal(await across(page), whole)
}))

test("the map can be moved, and letting go opens nothing", () => visit("desktop", "/", async page => {
  await page.locator('[data-zoom="in"]').click(); await page.locator('[data-zoom="in"]').click()
  const box = (await page.locator("#stage").boundingBox())!, before = await dotAt(page, "NDA review")
  const empty = await page.evaluate(b => { for (let x = b.x + 80; x < b.x + b.width - 200; x += 9) for (let y = b.y + 80; y < b.y + b.height - 200; y += 9) { const e = document.elementFromPoint(x, y); if (e?.closest("#map") && !e.closest("a") && [...document.querySelectorAll("#map a circle")].every(c => { const r = c.getBoundingClientRect(); return Math.hypot(r.x + r.width / 2 - x, r.y + r.height / 2 - y) > 40 })) return { x, y } } return null }, box)
  assert.ok(empty)
  await page.mouse.move(empty.x, empty.y); await page.mouse.down(); await page.mouse.move(empty.x + 60, empty.y + 45, { steps: 5 }); await page.mouse.up()
  const now = await dotAt(page, "NDA review")
  assert.ok(Math.abs(now.x - before.x - 60) < 2 && Math.abs(now.y - before.y - 45) < 2, JSON.stringify([before, now]))
  assert.equal(await heading(page), "All notes")
}))

test("a note can be pulled, its links follow, and it goes back", () => visit("desktop", "/", async page => {
  // The map opens out when it first appears.
  await page.waitForTimeout(1100)
  const start = await dotAt(page, "Employment contract"), friend = brain.graph().dots[brain.graph().dots.find(d => d.title === "Employment contract")!.near[0]].title, near = await dotAt(page, friend)
  await page.mouse.move(start.x, start.y); await page.mouse.down(); await page.mouse.move(start.x - 90, start.y + 60, { steps: 6 })
  assert.ok(far(await dotAt(page, "Employment contract"), { x: start.x - 90, y: start.y + 60 }) < 2)
  assert.ok(far(await dotAt(page, friend), near) > 10)
  assert.ok(await page.evaluate(() => {
    const n = document.querySelector('.dots a[aria-label="Employment contract"]')!.getAttribute("data-n"), c = document.querySelector(`.dots a[data-n="${n}"] circle`)!, l = document.querySelector(`.links path[data-a="${n}"]`) ?? document.querySelector(`.links path[data-b="${n}"]`)!
    return l.getAttribute("d")!.includes(`${c.getAttribute("cx")} ${c.getAttribute("cy")}`)
  }), "the line still ends at the note")
  await page.mouse.up()
  await page.waitForTimeout(600)
  assert.ok(far(await dotAt(page, "Employment contract"), start) < 1 && far(await dotAt(page, friend), near) < 1)
  assert.equal(await heading(page), "All notes")
  await page.mouse.click(start.x, start.y)
  await becomes(page, "Employment contract")
}, "no-preference"))

test("pressing a topic flies to it, and opening a note shows it with those it is linked with", () => visit("desktop", "/", async page => {
  const whole = await across(page)
  await page.locator('.topics a[data-name="Contracts"] text').click()
  await becomes(page, "Contracts")
  await page.waitForTimeout(700)
  assert.ok(await across(page) < whole / 1.8)
  assert.ok((await names(page)).filter(n => n.startsWith("Contract ")).length > 25)
  await page.locator('.dots a[aria-label="Contract 205"] circle').click()
  await becomes(page, "Contract 205")
  await page.waitForTimeout(700)
  const graph = brain.graph(), dot = graph.dots.find(d => d.title === "Contract 205")!
  assert.deepEqual((await names(page)).sort(), ["Contract 205", ...dot.near.map(i => graph.dots[i].title)].sort())
  await page.keyboard.press("Escape")
  await becomes(page, "All notes")
  await page.waitForTimeout(700)
  assert.equal(await across(page), whole)
}, "no-preference"))

test("with a note, a topic, a search or a view open, every other dot still answers", () => visit("desktop", "/", async page => {
  const problems: string[] = [], graph = brain.graph()
  for (const path of ["/note?id=Ada%20Pell.md", "/?topic=Results", "/?q=privacy", "/?show=recent", "/?show=skills", "/?tag=weekly"]) {
    await page.goto(site.base + path)
    await page.keyboard.press("0")
    for (const [i, dot] of graph.dots.entries()) {
      const at = await dotAt(page, dot.title)
      await page.mouse.move(at.x, at.y)
      const seen = await page.evaluate(() => [document.querySelector("#tip b")?.textContent, document.querySelector("#tip")!.hasAttribute("hidden"), document.querySelectorAll(".links path.mine").length])
      if (seen[0] !== dot.title || seen[1] || seen[2] !== dot.near.length) problems.push(`${path} ${i} ${dot.title}: ${JSON.stringify(seen)}`)
    }
  }
  assert.deepEqual(problems, [])
}))

test("pointing at a topic or a dashed point lights it from the list too, and leaving clears it", () => visit("desktop", "/?show=wanted", async page => {
  await page.locator("#panel .notes a").first().hover()
  assert.equal(await page.locator(".wanted a.on").count(), 1)
  await page.locator('#side a:has-text("Clients")').hover()
  assert.equal(await page.locator(".dots a.on").count(), brain.graph().topics.find(t => t.name === "Clients")!.count)
  await page.goto(site.base)
  const at = await dotAt(page, "NDA review")
  await page.mouse.move(at.x, at.y)
  assert.equal(await page.locator("#map.some").count(), 1)
  await page.evaluate(() => document.documentElement.dispatchEvent(new PointerEvent("pointerleave")))
  assert.deepEqual([await page.locator("#map.some").count(), await page.locator("#tip").isVisible()], [0, false])
  await page.locator("#panel .notes a").nth(2).hover()
  await page.mouse.wheel(0, 600)
  await page.waitForTimeout(200)
  assert.ok(await page.evaluate(() => { const row = document.querySelector("#panel .notes a:hover"), on = document.querySelector(".dots a.focus"); return (row?.getAttribute("data-n") ?? null) === (on?.getAttribute("data-n") ?? null) }))
}))

test("opening the same thing again is not another step back", () => visit("desktop", "/", async page => {
  for (let i = 0; i < 3; i++) { await page.locator('#side a:has-text("Changed this week")').click(); await becomes(page, "Changed this week") }
  await page.goBack()
  await becomes(page, "All notes")
}))

for (const size of ["ipad", "phone"] as const) test(`${size}: two fingers zoom the map, and one finger then moves it`, () => visit(size, "/", async page => {
  await page.evaluate(() => scrollTo(0, 0))
  const cdp = await page.context().newCDPSession(page), box = (await page.locator("#map").boundingBox())!, x = box.x + box.width / 2, y = box.y + box.height / 2, whole = await across(page)
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", ...points: [number, number][]) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) })
  await touch("touchStart", [x - 30, y], [x + 30, y])
  for (let i = 1; i <= 6; i++) await touch("touchMove", [x - 30 - i * 10, y], [x + 30 + i * 10, y])
  await touch("touchEnd")
  await page.waitForTimeout(100)
  assert.ok(await across(page) < whole / 1.8, String(await across(page)))
  const before = await dotAt(page, "NDA review")
  await touch("touchStart", [x, y])
  for (let i = 1; i <= 6; i++) await touch("touchMove", [x + i * 8, y + i * 5])
  await touch("touchEnd")
  assert.ok(far(await dotAt(page, "NDA review"), before) > 30)
  assert.equal(await heading(page), "All notes")
}))

const inSight = (page: Page) => page.evaluate(() => {
  const covers = innerWidth < 1180 ? [] : ["#side", "#panel", "#search"].map(s => document.querySelector(s)!.getBoundingClientRect()), box = innerWidth < 1180 ? document.querySelector("#stage")!.getBoundingClientRect() : new DOMRect(0, 0, innerWidth, innerHeight)
  return [...document.querySelectorAll(".dots a circle, .skills a circle")].map(e => e.getBoundingClientRect()).filter(b => b.x > box.left && b.right < box.right && b.y > box.top && b.bottom < box.bottom && !covers.some(c => b.x < c.right && b.right > c.left && b.y < c.bottom && b.bottom > c.top)).length
})
for (const size of ["desktop", "ipad", "phone"] as const) test(`${size}: zooming in never ends with nothing to see`, () => visit(size, "/", async page => {
  for (let i = 0; i < 6; i++) await page.keyboard.press("+")
  await page.waitForTimeout(100)
  assert.ok(await inSight(page) > 3 && (await names(page)).length > 2, `after +: ${await inSight(page)}, ${await names(page)}`)
  if (size !== "desktop") return
  const box = (await page.locator("#stage").boundingBox())!
  for (const [x, y] of [[box.x + 60, box.y + 20], [box.x + box.width - 60, box.y + 20], [box.x + box.width / 2, box.y + box.height / 2], [box.x + 60, box.y + box.height - 20]]) {
    await page.keyboard.press("0")
    await page.mouse.move(x, y)
    for (let i = 0; i < 25; i++) await page.mouse.wheel(0, -120)
    await page.waitForTimeout(60)
    assert.ok(await inSight(page) > 0, `at ${x}, ${y}`)
  }
}))

test("every quick press of a zoom button counts", () => visit("desktop", "/", async page => {
  const whole = await across(page)
  await page.evaluate(() => { for (let i = 0; i < 2; i++) (document.querySelector('[data-zoom="in"]') as HTMLElement).click() })
  await page.waitForTimeout(600)
  assert.ok(Math.abs(whole / await across(page) - 1.6 ** 2) < 0.05)
}, "no-preference"))

// The browser moves a tap to a link close by, unless what is under the finger answers to a press. Wider letters bring names closer to other notes.
for (const apart of [0, 0.4, 0.8]) test(`pressing the name of a note opens that note${apart ? `, with letters ${apart}px further apart` : ""}`, () => visit("phone", "/", async page => {
  const widths = () => page.evaluate(() => [...document.querySelectorAll(".names text")].map(t => [t.textContent!, (t as SVGTextElement).getBoundingClientRect().width] as const))
  await page.goto(site.base + "/?topic=Playbooks")
  const usual = new Map(await widths())
  if (apart) {
    await page.route("**/app.js*", async route => {
      const real = await route.fetch(), text = await real.text(), wider = text.replace('pen.font = "500 13px system-ui, sans-serif"', `$&; pen.letterSpacing = "${apart}px"`)
      assert.notEqual(wider, text)
      await route.fulfill({ response: real, body: wider })
    })
    await page.addInitScript(px => addEventListener("DOMContentLoaded", () => { const wide = new CSSStyleSheet(); wide.replaceSync(`.names text { letter-spacing: ${px}px }`); document.adoptedStyleSheets = [wide] }), apart)
    await page.goto(site.base + "/?topic=Playbooks")
    const both = (await widths()).filter(([name]) => usual.has(name))
    assert.ok(both.length > 3 && both.every(([name, w]) => w > usual.get(name)! + 3), JSON.stringify(both))
  }
  for (let i = 0; i < 12; i++) {
    await page.evaluate(() => scrollTo(0, 0))
    const name = await page.evaluate(n => { const t = document.querySelectorAll(".names text")[n]; if (!t) return null; const b = t.getBoundingClientRect(); return { text: t.textContent!, x: b.x + b.width / 2, y: b.y + b.height / 2 } }, i)
    if (!name) { assert.ok(i > 3); return }
    await page.touchscreen.tap(name.x, name.y)
    await becomes(page, name.text)
    await page.goto(site.base + "/?topic=Playbooks")
  }
}))

test("a note that is pulled keeps its name, stays on the map, and can be caught on its way back", () => visit("desktop", "/", async page => {
  await page.waitForTimeout(1100)
  const start = await dotAt(page, "NDA review"), box = (await page.locator("#stage").boundingBox())!
  await page.mouse.move(start.x, start.y); await page.mouse.down(); await page.mouse.move(1400, 20, { steps: 8 })
  const held = await dotAt(page, "NDA review")
  assert.ok(held.x < box.x + box.width && held.y >= box.y)
  const name = (await page.locator('.names text:text-is("NDA review")').boundingBox())!
  assert.ok(far({ x: name.x + name.width / 2, y: name.y + name.height / 2 }, held) < 90, "the name goes with it")
  await page.mouse.move(700, 300, { steps: 4 })
  // Hold it still early on its way back, so that a slow computer catches it as well.
  await page.evaluate(() => { const real = window.requestAnimationFrame, w = window as unknown as { again: () => void }; let left = 1; window.requestAnimationFrame = f => left-- > 0 ? real(f) : 0; w.again = () => { window.requestAnimationFrame = real } })
  await page.mouse.up()
  await page.waitForTimeout(100)
  const now = await dotAt(page, "NDA review")
  await page.mouse.move(now.x, now.y); await page.mouse.down()
  const caught = await dotAt(page, "NDA review")
  await page.mouse.move(now.x + 12, now.y, { steps: 3 })
  assert.ok(Math.abs((await dotAt(page, "NDA review")).x - caught.x - 12) < 3)
  assert.ok(far(caught, start) > 20)
  await page.evaluate(() => (window as unknown as { again: () => void }).again())
  await page.mouse.up()
  await page.waitForTimeout(600)
  assert.ok(far(await dotAt(page, "NDA review"), start) < 1)
}, "no-preference"))

test("news is said, and does not move what somebody is looking at", () => visit("desktop", "/", async page => {
  await page.keyboard.press("+"); await page.keyboard.press("+"); await page.keyboard.press("+")
  const middle = await page.evaluate(() => { const b = document.querySelector("#stage")!.getBoundingClientRect(), far = (e: Element) => { const c = e.getBoundingClientRect(); return Math.hypot(c.x - b.x - b.width / 2, c.y - b.y - b.height / 2) }; return [...document.querySelectorAll(".dots a circle")].sort((p, q) => far(p) - far(q))[0].parentElement!.getAttribute("aria-label")! })
  const before = await dotAt(page, middle)
  brain.store.add({ title: "Just arrived", text: "x", tags: ["contracts"] })
  await page.waitForFunction(() => document.querySelector("#said")!.textContent === "New note: Just arrived", null, { timeout: 9000 })
  assert.ok(far(await dotAt(page, middle), before) < 3)
}))

test("pressing the name of a skill opens that skill, and the other names stay", () => visit("desktop", "/?show=skills", async page => {
  const all = (await names(page)).length, name = await page.evaluate(() => { const t = document.querySelectorAll(".names text")[5], b = t.getBoundingClientRect(); return { text: t.textContent!, x: b.x + b.width / 2, y: b.y + b.height / 2 } })
  await page.mouse.move(name.x - 6, name.y); await page.mouse.move(name.x, name.y)
  assert.ok(all > 40 && Math.abs((await names(page)).length - all) < 4)
  assert.ok((await names(page)).includes(name.text))
  await page.mouse.click(name.x, name.y)
  await becomes(page, name.text)
}))

for (const caught of [false, true]) test(`a second finger sends a ${caught ? "caught" : "pulled"} note home`, () => visit("ipad", "/?topic=Playbooks", async page => {
  await page.waitForTimeout(1000)
  await page.evaluate(() => scrollTo(0, 0))
  const cdp = await page.context().newCDPSession(page), at = await dotAt(page, "Employment contract"), place = () => page.evaluate(() => document.querySelector('.dots a[aria-label="Employment contract"] circle')!.getAttribute("cx")), home = await place()
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", ...points: [number, number][]) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) })
  await touch("touchStart", [at.x, at.y])
  for (let i = 1; i <= 5; i++) await touch("touchMove", [at.x + i * 12, at.y])
  assert.notEqual(await place(), home)
  let x = at.x + 60
  if (caught) {
    await page.evaluate(() => { const real = window.requestAnimationFrame; let left = 1; window.requestAnimationFrame = f => left-- > 0 ? real(f) : 0 })
    await touch("touchEnd")
    await page.waitForTimeout(100)
    x = (await dotAt(page, "Employment contract")).x
    await touch("touchStart", [x, at.y])
    assert.notEqual(await place(), home)
  }
  await touch("touchStart", [x, at.y], [x + 100, at.y])
  await touch("touchMove", [x - 10, at.y], [x + 110, at.y])
  await touch("touchEnd")
  await page.waitForTimeout(500)
  assert.ok(Math.abs(Number(await place()) - Number(home)) < 0.01)
}, caught ? "no-preference" : "reduce"))
