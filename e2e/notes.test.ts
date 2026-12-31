// Drives the real page in Chrome: npm run e2e
/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
import assert from "node:assert/strict"
import { after, before, test } from "node:test"
import { Site, becomes, heading } from "./site.ts"

const site = new Site(), { brain } = site, visit = site.visit.bind(site)
before(() => site.open())
after(() => site.close())

test("a save that fails keeps the text, and nothing can be typed that would be lost", () => visit("desktop", "/new", async page => {
  await page.fill("#title", "Too long"); await page.fill("#text", "more than fits")
  await page.route("**/new", route => route.continue({ postData: `${route.request().postData()!.replace(/text=[^&]*/, "")}&text=${"x".repeat(5_100_000)}` }), { times: 1 })
  await page.locator(".write button").click()
  await page.waitForSelector(".problem[role=alert]")
  assert.match((await page.locator(".problem").textContent())!, /too big.*Nothing has been saved/)
  assert.equal(await page.inputValue("#text"), "more than fits")
  await page.fill("#text", "short now")
  await page.route("**/new", async route => { await new Promise(done => setTimeout(done, 500)); await route.continue() })
  await page.locator(".write button").click()
  assert.deepEqual(await page.evaluate(() => [(document.querySelector("#title") as HTMLInputElement).readOnly, (document.querySelector("#text") as HTMLTextAreaElement).readOnly]), [true, true])
  await becomes(page, "Too long")
}))

test("a look for news never takes the place of what somebody asked for", () => visit("desktop", "/", async page => {
  await page.route("**/note?id=NDA%20review.md", async route => { await new Promise(done => setTimeout(done, 5500)); await route.continue() })
  await page.locator('.dots a[aria-label="NDA review"] circle').click()
  brain.store.add({ title: "While waiting", text: "x", tags: ["ideas"] })
  await page.waitForFunction(() => document.querySelector("#panel h1")?.textContent === "NDA review", null, { timeout: 9000 })
}))

test("while a note is edited, its own dot stays lit when others arrive", () => visit("desktop", "/edit?id=NDA%20review.md", async page => {
  await page.fill("#text", "still typing")
  brain.store.add({ title: "AAA first in the list", text: "x", tags: ["ideas"] })
  await page.waitForSelector('.dots a[aria-label="AAA first in the list"]', { state: "attached", timeout: 7000 })
  assert.equal(await page.evaluate(() => document.querySelector(".dots a.focus")?.getAttribute("aria-label")), "NDA review")
  assert.equal(await page.inputValue("#text"), "still typing")
}))

test("what has happened is said, and shown", () => visit("phone", "/new", async page => {
  const said = (text: string) => page.waitForFunction(t => document.querySelector("#said")!.textContent!.startsWith(t) && document.querySelector("#said")!.getBoundingClientRect().width > 20, text)
  await page.fill("#title", "   "); await page.fill("#text", "kept"); await page.locator(".write button").click()
  await page.waitForSelector(".problem")
  assert.deepEqual(await page.evaluate(() => [document.activeElement!.id, document.activeElement!.getAttribute("aria-invalid")]), ["title", "true"])
  await page.fill("#title", "Said aloud"); await page.locator(".write button").click()
  await said("Saved")
  await page.locator('button:has-text("Delete")').click()
  await said("Deleted")
  await page.goBack()
  await page.waitForFunction(() => document.activeElement?.tagName === "H1")
}))

for (const [width, height] of [[844, 390], [720, 450]]) test(`${width} by ${height}: the whole map fits on the screen`, () => visit("phone", "/", async page => {
  await page.setViewportSize({ width, height })
  assert.ok((await page.locator("#map").boundingBox())!.height <= height)
}))

test("search lights what it finds as you type, and says how many", () => visit("desktop", "/note?id=Payment%20clause.md", async page => {
  await page.locator("#search input").pressSequentially("privacy", { delay: 60 })
  await becomes(page, "Notes about “privacy”")
  const found = brain.search("privacy", 200).length
  assert.equal(await page.locator(".dots a.on").count(), found)
  assert.match((await page.locator("#said").textContent())!, new RegExp(`${found} notes`))
  await page.goBack()
  await becomes(page, "Payment clause")
}))

test("a skill can be pointed at and opened", () => visit("desktop", "/", async page => {
  const skill = page.locator('.skills a[data-s="price-a-contract"] circle')
  await skill.hover()
  assert.equal(await page.locator("#tip b").textContent(), "Skill: price-a-contract")
  await skill.click()
  await becomes(page, "price-a-contract")
  await page.locator(".back a").click()
  await becomes(page, "Skills")
}))

test("a note from an AI tool lights up, and does not disturb what somebody is doing", () => visit("desktop", "/note?id=NDA%20review.md", async page => {
  await page.evaluate(() => getSelection()!.selectAllChildren(document.querySelector(".text p")!))
  const selected = await page.evaluate(() => String(getSelection()))
  brain.store.add({ title: "A note from outside", text: "See [[Employment contract]]", tags: ["ideas"] })
  await page.waitForSelector('.dots a.fresh[aria-label="A note from outside"]', { timeout: 7000 })
  assert.equal(await page.evaluate(() => String(getSelection())), selected)
  assert.equal(await page.evaluate(() => document.querySelector(".dots a.focus")?.getAttribute("aria-label")), "NDA review")
  await page.locator('#side a[href="/new"]').click()
  await page.fill("#text", "one two three")
  await page.evaluate(() => (document.querySelector("#text") as HTMLTextAreaElement).setSelectionRange(3, 3))
  brain.store.add({ title: "Another from outside", text: "x", tags: ["ideas"] })
  await page.waitForSelector('.dots a[aria-label="Another from outside"]', { state: "attached", timeout: 7000 })
  assert.deepEqual(await page.evaluate(() => { const t = document.querySelector("#text") as HTMLTextAreaElement; return [t.value, t.selectionStart, document.activeElement === t] }), ["one two three", 3, true])
}))

test("the keyboard reaches everything, in the order it is on the page", () => visit("desktop", "/", async page => {
  const parts: string[] = []
  for (let i = 0; i < 48; i++) {
    await page.keyboard.press("Tab")
    const part = await page.evaluate(() => document.activeElement!.closest("#side, #map, #zoom, #search, #panel")?.id ?? "skip")
    if (parts.at(-1) !== part) parts.push(part)
  }
  assert.deepEqual(parts, ["skip", "side", "map", "zoom", "search", "panel"])
  await page.keyboard.press("Enter")
  await page.waitForFunction(() => document.activeElement?.tagName === "H1")
}))

test("nothing typed is lost while the brain is stopped", () => visit("desktop", "/new", async page => {
  await page.fill("#title", "While away"); await page.fill("#text", "keep me")
  const port = Number(new URL(site.base).port)
  await site.stop()
  await page.locator(".write button").click()
  await page.waitForSelector("body[data-lost]")
  assert.equal(await page.inputValue("#text"), "keep me")
  await site.start(port)
  await page.waitForSelector("body:not([data-lost])", { timeout: 7000 })
  await page.locator(".write button").click()
  await becomes(page, "While away")
}))

test("everything works with scripts turned off", async () => {
  const context = await site.browser.newContext({ javaScriptEnabled: false, viewport: { width: 1440, height: 900 } }), page = await context.newPage()
  try {
    await page.goto(site.base)
    await page.locator('.dots a[aria-label="Slow search"] circle').click()
    assert.equal(await heading(page), "Slow search")
    await page.fill("#search input", "prefers"); await page.press("#search input", "Enter")
    await page.locator('#panel .notes a:has-text("Mara Finch")').click()
    await page.locator('.actions a:has-text("Edit")').click()
    await page.fill("#text", "Changed without scripts"); await page.locator(".write button").click()
    assert.match((await page.locator(".text").textContent())!, /Changed without scripts/)
  } finally { await context.close() }
})

test("nothing can be typed that a page on its way would throw away", () => visit("desktop", "/new", async page => {
  let go = () => {}
  await page.route("**/?topic=Playbooks", async route => { await new Promise<void>(done => go = done); await route.continue() })
  await page.locator('#side a:has-text("Playbooks")').click()
  await page.locator("#text").focus()
  await page.keyboard.type("too late")
  assert.equal(await page.inputValue("#text"), "")
  go()
  await becomes(page, "Playbooks")
}))

test("a look for news leaves a search that is about to start alone", () => visit("desktop", "/", async page => {
  await page.evaluate(() => {
    const field = document.querySelector<HTMLInputElement>("#search input")!, real = window.fetch
    let once = true
    // Type just before the news arrives, so that the search is still waiting to start.
    window.fetch = async (...of) => {
      const answer = await real(...of)
      if (String(of[0]) === "/key" && once) { once = false; field.value = "nda"; field.dispatchEvent(new Event("input", { bubbles: true })) }
      return answer
    }
  })
  brain.store.add({ title: "Fresh news", text: "x" })
  await becomes(page, "Notes about “nda”")
  await page.locator('#panel .notes a:has-text("NDA review")').first().waitFor()
}))

test("going back to a list returns to the same place in it", () => visit("phone", "/", async page => {
  const row = page.locator("#panel .notes a").nth(30)
  for (const back of [() => page.locator(".back a").click(), () => page.goBack()]) {
    await row.evaluate(e => scrollTo(0, scrollY + e.getBoundingClientRect().top - 300))
    const place = await page.evaluate(() => scrollY), title = await row.locator(".what").textContent()
    await row.click()
    await becomes(page, title!)
    await page.waitForTimeout(500)
    await back()
    await becomes(page, "All notes")
    await page.waitForTimeout(500)
    assert.ok(Math.abs(await page.evaluate(() => scrollY) - place) < 5)
  }
}))

test("a slow save says so, and a deleted note can be put back from its old address", () => visit("desktop", "/new", async (page, asked) => {
  asked.yes = true
  await page.route("**/new", async route => { await new Promise(r => setTimeout(r, 700)); await route.continue() }, { times: 1 })
  await page.fill("#title", "Slowly saved"); await page.fill("#text", "x"); await page.locator(".write button").click()
  assert.equal(await page.locator(".write button").textContent(), "Saving…")
  await becomes(page, "Slowly saved")
  await page.locator('button:has-text("Delete")').click()
  await becomes(page, "All notes")
  await page.goBack()
  await becomes(page, "Slowly saved has been deleted")
  await page.locator('a:has-text("See the note")').click()
  await page.locator('button:has-text("Put this version back")').click()
  await becomes(page, "Slowly saved")
}))
