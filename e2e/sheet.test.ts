// The list that is put away on a wide screen, and the sheet of notes on a small one: npm run e2e
/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
import assert from "node:assert/strict"
import { after, before, test } from "node:test"
import { type Page, Site, becomes, heading } from "./site.ts"

const site = new Site(), visit = site.visit.bind(site)
before(() => site.open())
after(() => site.close())
const top = (page: Page, part: string) => page.locator(part).evaluate(e => e.getBoundingClientRect().top)
const shown = (page: Page) => page.locator("#panel").isVisible()

test("the list is put away until it is asked for, and the map has its room", () => visit("tucked", "/", async page => {
  const width = async () => (await page.locator("#stage").boundingBox())!.width, before = await width()
  assert.deepEqual([await shown(page), await page.locator("#list").getAttribute("aria-expanded")], [false, "false"])
  assert.match((await page.locator("#list").getAttribute("aria-label"))!, /^List: All notes, \d+ notes$/)
  await page.locator("#list").click()
  assert.deepEqual([await shown(page), await page.locator("#list").getAttribute("aria-expanded")], [true, "true"])
  assert.ok(await width() < before - 200)
  assert.ok((await page.locator("#panel").boundingBox())!.width < 300)
  await page.reload()
  assert.equal(await shown(page), true, "it is remembered")
  await page.locator("#list").click()
  await page.reload()
  assert.equal(await shown(page), false)
}))

test("a topic lights the map and leaves the list away, and a note opens beside the map", () => visit("tucked", "/", async page => {
  await page.locator('#side a:has-text("Playbooks")').click()
  await becomes(page, "Playbooks")
  assert.equal(await shown(page), false)
  assert.equal(await page.evaluate(() => document.activeElement!.id), "list", "the keyboard goes to where the list is")
  assert.match((await page.locator("#list").getAttribute("aria-label"))!, /^List: Playbooks, 10 notes$/)
  await page.locator('.dots a[aria-label="NDA review"] circle').click()
  await becomes(page, "NDA review")
  assert.deepEqual([await shown(page), await page.locator("#list").isVisible()], [true, false])
  await page.locator(".back a").click()
  await becomes(page, "Playbooks")
  assert.equal(await shown(page), false)
  await page.fill("#search input", "privacy")
  await becomes(page, "Notes about “privacy”")
  assert.equal(await shown(page), true, "what a search finds is always shown")
}))

test("the link past the map opens the list", () => visit("tucked", "/", async page => {
  await page.keyboard.press("Tab")
  await page.keyboard.press("Enter")
  await page.waitForSelector("#panel", { state: "visible" })
}))

test("opening something from the map never loads the whole page again", () => visit("tucked", "/", async page => {
  await page.evaluate(() => { (window as unknown as { mine: boolean }).mine = true })
  for (const [part, title] of [['.dots a[aria-label="NDA review"] circle', "NDA review"], [".centre .disc", "All notes"], ['.tagged a[data-t="prices"] .disc', "#prices"]]) {
    await page.keyboard.press("0")
    await page.locator(part).click()
    await becomes(page, title)
  }
  assert.equal(await page.evaluate(() => (window as unknown as { mine?: boolean }).mine), true)
}))

for (const size of ["phone", "ipad"] as const) test(`${size}: the notes slide over a map that stays still, and the search stays in reach`, () => visit(size, "/", async page => {
  const map = await top(page, "#stage"), sheet = await top(page, "#search")
  assert.ok(sheet > 300 && sheet < await page.evaluate(() => innerHeight) - 180, `the sheet starts at ${sheet}`)
  await page.evaluate(() => scrollTo(0, 900))
  assert.deepEqual([await top(page, "#stage"), await top(page, "#search")], [map, 0])
  assert.ok(await page.evaluate(() => { const b = document.querySelector("#search .add")!.getBoundingClientRect(); return document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)!.closest(".add") !== null }))
}))

test("phone: a note that is tapped on the map opens below it, and one from the list opens at its top", () => visit("phone", "/", async page => {
  const at = (await page.locator('.dots a[aria-label="NDA review"] circle').boundingBox())!
  await page.touchscreen.tap(at.x + at.width / 2, at.y + at.height / 2)
  await becomes(page, "NDA review")
  assert.equal(await page.evaluate(() => scrollY), 0)
  const title = await top(page, "#panel h1")
  assert.ok(title > await top(page, "#stage") + 300 && title < 844 - 120, String(title))
  await page.locator(".back a").click()
  await becomes(page, "All notes")
  await page.evaluate(() => scrollTo(0, 900))
  await page.locator("#panel .notes a").nth(16).click()
  await page.waitForSelector("#panel[data-focus]")
  await page.waitForFunction(() => { const { top } = document.querySelector("#panel h1")!.getBoundingClientRect(); return top > 0 && top < 160 })
}))

test("phone: nothing that is not drawn can be tapped", () => visit("phone", "/", async page => {
  const { x, y } = await page.evaluate(() => {
    // A finger also reaches the names nearby, which are not what this is about.
    document.querySelector("#map .topics")!.remove()
    const svg = document.querySelector("#map") as SVGSVGElement, m = svg.getScreenCTM()!, dots = [...document.querySelectorAll<SVGCircleElement>(".dots circle, .wanted circle, .skills circle")]
    for (const c of document.querySelectorAll<SVGCircleElement>(".tagged .hit, .clocks .hit")) {
      const x = c.cx.baseVal.value, y = c.cy.baseVal.value, at = { x: x * m.a + m.e, y: y * m.a + m.f }
      if (at.x > 20 && at.x < innerWidth - 20 && at.y > 60 && at.y < 440 && !document.elementFromPoint(at.x, at.y)?.closest("a, #search, .brand, #more") && !dots.some(d => Math.hypot(d.cx.baseVal.value - x, d.cy.baseVal.value - y) * m.a < 40)) return at
    }
    return { x: 0, y: 0 }
  })
  assert.ok(x, "there is such a place")
  await page.touchscreen.tap(x, y)
  await page.waitForTimeout(300)
  assert.equal(await heading(page), "All notes")
}))

test("phone: a search starts at its first result, wherever the list was", () => visit("phone", "/", async page => { for (const enter of [false, true]) {
  await page.goto(site.base)
  await page.evaluate(() => scrollTo(0, 1500))
  await page.locator("#search input").evaluate((e, now) => { const f = e as HTMLInputElement; f.focus({ preventScroll: true }); f.value = "contract"; if (now) f.form!.requestSubmit(); else f.dispatchEvent(new Event("input", { bubbles: true })) }, enter)
  await becomes(page, "Notes about “contract”")
  await page.waitForFunction(() => { const row = document.querySelector("#panel .notes a")!.getBoundingClientRect(), field = document.querySelector("#search")!.getBoundingClientRect(); return field.top === 0 && row.top >= field.bottom && row.top < innerHeight / 2 })
  if (!enter) assert.equal(await page.evaluate(() => document.activeElement!.getAttribute("name")), "q")
  // Taken away again, the whole list starts at its top too.
  await page.evaluate(() => scrollTo(0, 1500))
  await page.locator("#search input").evaluate((e, now) => { const f = e as HTMLInputElement; f.focus({ preventScroll: true }); f.value = ""; if (now) f.form!.requestSubmit(); else f.dispatchEvent(new Event("input", { bubbles: true })) }, enter)
  await becomes(page, "All notes")
  await page.waitForFunction(() => { const row = document.querySelector("#panel .notes a")!.getBoundingClientRect(); return row.top >= document.querySelector("#search")!.getBoundingClientRect().bottom && row.top < innerHeight / 2 })
} }))

test("phone: a delete that is refused shows why", () => visit("phone", "/note?id=Payment%20clause.md", async (page, asked) => {
  asked.yes = true
  const { store } = site.brain, note = store.read("Payment clause.md")
  const key = await page.evaluate(async () => (await fetch("/key")).text())
  await page.route("**/key", route => route.fulfill({ body: key }))
  store.update("Payment clause.md", "changed elsewhere", note.version)
  await page.locator('button:has-text("Delete")').click()
  const why = page.locator("#panel", { hasText: "has changed since you opened it, so it has not been deleted" })
  await why.waitFor()
  await page.waitForTimeout(500)
  const at = await why.getByText("has changed since").first().evaluate(e => { const b = e.getBoundingClientRect(); return [b.top, b.bottom, document.elementFromPoint(b.x + 5, b.y + 5) === e] })
  assert.ok(Number(at[0]) > 0 && Number(at[1]) < 400 && at[2], String(at))
}))

test("phone: a search that was left does not move the list that is open now", { timeout: 30_000 }, () => visit("phone", "/?topic=Contracts", async page => {
  await page.locator('#side .kinds a:has-text("All notes")').click()
  await becomes(page, "All notes")
  await page.evaluate(() => scrollTo(0, 1500))
  let go = () => {}, came = () => {}
  const held = new Promise<void>(done => came = done)
  await page.route("**/?q=contract", async route => { came(); await new Promise<void>(done => go = done); await route.continue() })
  await page.locator("#search input").evaluate(e => { const f = e as HTMLInputElement; f.focus({ preventScroll: true }); f.value = "contract"; f.form!.requestSubmit() })
  await held
  await page.evaluate(() => (document.querySelector("#panel .notes a:nth-child(1)") as HTMLElement).click())
  await page.waitForSelector("#panel[data-focus]")
  await page.locator(".back a").evaluate(a => (a as HTMLElement).click())
  await becomes(page, "All notes")
  await page.evaluate(() => scrollTo(0, 1500))
  const late = page.waitForResponse("**/?q=contract")
  go()
  await (await late).finished()
  await page.waitForTimeout(200)
  assert.equal(await page.evaluate(() => scrollY), 1500)
}))

test("phone: Escape takes a search away and shows the newest notes", () => visit("phone", "/", async page => { for (const erased of [false, true]) {
  await page.goto(site.base + "/?q=contract")
  await page.evaluate(() => scrollTo(0, 1500))
  await page.locator("#search input").evaluate((e, erased) => {
    const f = e as HTMLInputElement
    f.focus({ preventScroll: true })
    if (erased) { f.value = ""; f.dispatchEvent(new Event("input", { bubbles: true })) }
    f.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))
  }, erased)
  await becomes(page, "All notes")
  await page.waitForFunction(() => { const row = document.querySelector("#panel .notes a")!.getBoundingClientRect(); return row.top >= document.querySelector("#search")!.getBoundingClientRect().bottom && row.top < innerHeight / 2 })
} }))

for (const erased of [false, true]) test(`phone: Escape stops a search that is on its way${erased ? ", also when its words are gone" : ""}`, { timeout: 30_000 }, () => visit("phone", "/", async page => {
  let go = () => {}, came = () => {}
  const held = new Promise<void>(done => came = done)
  await page.route("**/?q=contract", async route => { came(); await new Promise<void>(done => go = done); await route.continue() })
  await page.locator("#search input").evaluate(e => { const f = e as HTMLInputElement; f.focus({ preventScroll: true }); f.value = "contract"; f.form!.requestSubmit() })
  await held
  await page.locator("#search input").evaluate((e, erased) => {
    if (erased) { (e as HTMLInputElement).value = ""; e.dispatchEvent(new Event("input", { bubbles: true })) }
    // It has to ask for the whole list at once, and not when the wait after typing is over.
    const asked: unknown[] = [], real = window.fetch
    window.fetch = (...a) => { asked.push(a[0]); return real(...a) }
    e.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))
    window.fetch = real
    if (asked[0] !== "/") throw new Error(`asked for ${asked}`)
  }, erased)
  await page.waitForTimeout(400)
  const late = page.waitForResponse("**/?q=contract")
  go()
  await (await late).finished()
  await page.waitForTimeout(200)
  assert.equal(new URL(page.url()).search, "")
  await becomes(page, "All notes")
}))

test("phone: Escape leaves the list alone when the search was already closed", { timeout: 30_000 }, () => visit("phone", "/?topic=Playbooks", async page => {
  let go = () => {}, came = () => {}
  const held = new Promise<void>(done => came = done)
  await page.route("**/?q=contract", async route => { came(); await new Promise<void>(done => go = done); await route.continue() })
  await page.locator("#search input").evaluate(e => { const f = e as HTMLInputElement; f.focus({ preventScroll: true }); f.value = "contract"; f.form!.requestSubmit() })
  await held
  await page.locator('#side .kinds a:has-text("All notes")').evaluate(a => (a as HTMLElement).click())
  await becomes(page, "All notes")
  await page.waitForFunction(() => !(document.querySelector("#search input") as HTMLInputElement).value)
  await page.evaluate(() => scrollTo(0, 1500))
  await page.evaluate(() => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })))
  await page.waitForTimeout(400)
  assert.equal(await page.evaluate(() => scrollY), 1500)
  go()
}))

test("a search that was left and then fails does not say that the brain has stopped", { timeout: 30_000 }, () => visit("desktop", "/", async page => {
  let go = () => {}, came = () => {}
  const held = new Promise<void>(done => came = done)
  await page.route("**/?q=contract", async route => { came(); await new Promise<void>(done => go = done); await route.abort() })
  await page.locator("#search input").evaluate(e => { const f = e as HTMLInputElement; f.focus(); f.value = "contract"; f.form!.requestSubmit() })
  await held
  await page.keyboard.press("Escape")
  await page.waitForTimeout(400)
  const failed = page.waitForEvent("requestfailed"), before = await page.locator("body").innerText()
  go()
  await failed
  await page.waitForTimeout(200)
  assert.equal(await page.locator("body").innerText(), before)
}))

test("phone: starting to search brings the sheet up, clear of the keyboard", () => visit("phone", "/", async page => {
  await page.locator("#search input").tap()
  await page.waitForFunction(() => document.querySelector("#search")!.getBoundingClientRect().top < 2)
}))

test("phone: a press beside the menu only closes it", () => visit("phone", "/", async page => {
  await page.locator("#more").tap()
  await page.touchscreen.tap(90, 810)
  await page.waitForTimeout(300)
  assert.deepEqual([await page.locator("#rest").isVisible(), await heading(page)], [false, "All notes"])
  await page.touchscreen.tap(90, 810)
  await page.waitForSelector("#panel[data-focus]")
}))

test("phone: back from a skill returns to the same place in the skills", () => visit("phone", "/?show=skills", async page => {
  await page.evaluate(() => scrollTo(0, 1500))
  await page.locator("#panel .notes a").nth(30).click()
  await page.waitForSelector("#panel[data-skill]:not([data-skill=''])")
  await page.waitForTimeout(300)
  const before = 1000
  await page.locator(".back a").click()
  await becomes(page, "Skills")
  await page.waitForTimeout(300)
  assert.ok(await page.evaluate(() => scrollY) > before)
}))

test("phone: a wide table moves sideways and its words stay whole", () => visit("phone", "/", async page => {
  site.brain.store.add({ title: "Wide", text: "| Ingredient | Morning | Afternoon | Evening | Supplier |\n|---|---|---|---|---|\n| Wholemeal flour | Seventeen | Twenty-five | Thirty | Eastbrook |" })
  await page.goto(`${site.base}/note?id=Wide.md`)
  const seen = await page.evaluate(() => { const t = document.querySelector(".text table")!, c = [...t.querySelectorAll("th")].map(e => e.getBoundingClientRect().height); return { over: t.scrollWidth > t.clientWidth, lines: Math.max(...c), side: document.documentElement.scrollWidth > innerWidth } })
  assert.ok(seen.over && seen.lines < 40 && !seen.side, JSON.stringify(seen))
}))

test("a small phone can still read every topic, and save without scrolling", () => visit("phone", "/", async page => {
  await page.setViewportSize({ width: 375, height: 553 })
  await page.reload()
  const least = await page.evaluate(() => { const scale = (document.querySelector("#map") as SVGSVGElement).getScreenCTM()!.a; return Math.min(...[...document.querySelectorAll("#map .topic")].map(e => parseFloat(getComputedStyle(e).fontSize) * scale)) })
  assert.ok(least >= 10.9, String(least))
  await page.goto(`${site.base}/new`)
  const save = (await page.locator(".write button").boundingBox())!
  assert.ok(save.y + save.height <= 553, String(save.y))
}))

test("phone: with more notes than the list holds, it says so", async () => {
  const many = new Site()
  try {
    await many.open()
    for (let i = 0; i < 80; i++) many.brain.store.add({ title: `Extra ${i}`, text: "x", tags: ["contracts"] })
    await many.visit("phone", "/", async page => {
      const said = page.locator("#panel .about", { hasText: "200" }).last()
      const box = (await said.boundingBox())!
      assert.ok(box.height > 12 && box.width > 100, JSON.stringify(box))
    })
  } finally { await many.close() }
})

test("a menu that is open does not stay over a page that has become wide", () => visit("ipad", "/", async page => {
  await page.locator("#more").click()
  await page.setViewportSize({ width: 1366, height: 1024 })
  await page.waitForFunction(() => document.querySelector("#rest")!.getBoundingClientRect().top > document.querySelector(".kinds")!.getBoundingClientRect().bottom - 1)
}))

test("with letters twice as large, no line of the list is on top of another", () => visit("desktop", "/", async page => {
  await page.evaluate(() => { document.documentElement.style.fontSize = "32px" })
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("#panel .notes .what")].filter(e => parseFloat(getComputedStyle(e).lineHeight) < parseFloat(getComputedStyle(e).fontSize) * 1.3).length), 0)
}))

test("the list stays when the script does not arrive", async () => {
  const page = await site.browser.newPage({ viewport: { width: 1440, height: 900 } })
  try {
    await page.route("**/app.js*", route => route.abort())
    await page.goto(site.base)
    assert.ok(await page.locator("#panel .notes a").first().isVisible())
  } finally { await page.close() }
})

test("phone: the rest of the list is behind a button, and choosing something puts it away", () => visit("phone", "/", async page => {
  assert.equal(await page.locator("#rest").isVisible(), false)
  await page.locator("#more").click()
  await page.locator('#rest a:has-text("Changed this week")').click()
  await becomes(page, "Changed this week")
  assert.equal(await page.locator("#rest").isVisible(), false)
  await page.locator("#more").click()
  await page.keyboard.press("Escape")
  await page.waitForTimeout(200)
  assert.deepEqual([await page.locator("#rest").isVisible(), await heading(page)], [false, "Changed this week"])
}))

test("phone: every topic has its name on the map, and the chosen one comes into view in its row", () => visit("phone", "/", async page => {
  assert.equal(await page.locator("#map .topic:visible").count(), brainTopics())
  assert.equal(await page.locator("#zoom").isVisible(), false)
  await page.locator("#map .topics a").last().evaluate(a => a.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })))
  await page.waitForFunction(() => { const b = document.querySelector(".kinds [aria-current]")!.getBoundingClientRect(); return !/All notes/.test(document.querySelector(".kinds [aria-current]")!.textContent!) && b.left >= 0 && b.right <= innerWidth })
  assert.equal(await page.locator('#zoom [data-zoom="all"]').isVisible(), true, "and there is a way back to the whole map")
}))
const brainTopics = () => site.brain.graph().topics.length

test("phone: with the keyboard open, Save stands on it and leaves the line being written free", () => visit("phone", "/new", async page => {
  // As Safari on an iPhone tells it: the page keeps its size, and the part in sight gets smaller and may move down.
  const keyboard = (height: number, top: number) => page.evaluate(([height, top]) => {
    for (const [name, value] of Object.entries({ height, offsetTop: top })) Object.defineProperty(visualViewport!, name, { value, configurable: true })
    visualViewport!.dispatchEvent(new Event("resize"))
  }, [height, top])
  const foot = (of: string) => page.locator(of).evaluate(e => e.getBoundingClientRect().bottom)
  const tall = page.viewportSize()!.height, size = () => page.locator("#text").evaluate(e => e.clientHeight), before = await size()
  for (const top of [0, 60, 205]) {
    await keyboard(384, top)
    const save = await foot(".write button")
    assert.ok(save <= 384 + top && save > 384 + top - 40, `${save} with ${top}`)
  }
  await page.locator("#text").focus()
  await page.keyboard.type(Array.from({ length: 30 }, (_, n) => `Line ${n}`).join("\n"))
  for (const [height, top] of [[384, 0], [384, 60], [384, 205], [300, 0], [150, 0]]) {
    await page.evaluate(() => scrollTo(0, 0))
    await keyboard(height, top)
    await page.keyboard.type("x")
    const box = await foot("#text"), bar = await page.locator(".write .actions").evaluate(e => e.getBoundingClientRect().top)
    const save = await foot(".write button")
    assert.ok(save <= height + top && save > height + top - 40 && box > top, `Save ends at ${save} and the box at ${box}, with ${height} and ${top}`)
    assert.ok(box <= bar + 1, `the box ends at ${box} and Save starts at ${bar}, with ${height} and ${top}`)
    // Moving the part in sight is pretended here, and only a real browser then follows the line that is written.
    if (!top) assert.ok(await page.locator("#text").evaluate(e => e.getBoundingClientRect().top) >= 0, `the first line is in sight, with ${height}`)
    // What may be left below is the space under the last line: 12 of the box and 4 of the line.
    assert.ok(await page.locator("#text").evaluate(e => e.scrollHeight - e.scrollTop - e.clientHeight <= 17), "the last line is in sight")
  }
  for (const height of [384, 150]) {
    await page.locator("#text").focus()
    await page.evaluate(() => scrollTo(0, 0))
    await keyboard(height, 0)
    await page.locator("#tags").evaluate((e: HTMLElement) => e.focus({ preventScroll: true }))
    await page.keyboard.type("x")
    const [top, end] = await page.locator("#tags").evaluate(e => [e.getBoundingClientRect().top, e.getBoundingClientRect().bottom]), bar = await page.locator(".write .actions").evaluate(e => e.getBoundingClientRect().top)
    assert.ok(top >= 0 && end <= bar + 1, `the tags are from ${top} to ${end} and Save starts at ${bar}, with ${height}`)
  }
  await page.evaluate(() => scrollTo(0, 0))
  await keyboard(tall - 60, 0)
  assert.equal(await size(), before, "a bar of the browser is not a keyboard")
  await keyboard(tall, 0)
  assert.equal(await size(), before)
}))
