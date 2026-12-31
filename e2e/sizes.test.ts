// Drives the real page in Chrome: npm run e2e
/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
import assert from "node:assert/strict"
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { after, before, describe, test } from "node:test"
import { SIZES, Site, type Size, becomes } from "./site.ts"

describe("at every size", { concurrency: 3 }, () => { for (const size of Object.keys(SIZES) as Size[]) describe(size, { concurrency: 1 }, () => {
  const site = new Site(), { brain, folder } = site, visit = site.visit.bind(site)
  before(() => site.open())
  after(() => site.close())

  test(`${size}: pointing at any dot lights that dot, its links and its name`, () => visit(size, "/", async page => {
    // Checked against the notes themselves, not against what the page says about them.
    const graph = brain.graph(), problems: string[] = []
    await page.evaluate(() => scrollTo(0, 0))
    for (const [i, dot] of graph.dots.entries()) {
      const at = await page.evaluate(n => { const b = document.querySelector(`.dots a[data-n="${n}"] circle`)!.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 } }, i)
      await page.mouse.move(at.x + 1, at.y + 1)
      const seen = await page.evaluate(() => ({ tip: document.querySelector("#tip b")!.textContent, focus: document.querySelector(".dots a.focus")?.getAttribute("data-n"), lit: [...document.querySelectorAll(".dots a.on")].map(e => Number(e.getAttribute("data-n"))), lines: document.querySelectorAll(".links path.mine").length }))
      const right = seen.tip === dot.title && seen.focus === String(i) && seen.lines === dot.near.length && String(seen.lit.sort((a, b) => a - b)) === String([i, ...dot.near].sort((a, b) => a - b))
      if (!right) problems.push(`${dot.title}: ${JSON.stringify(seen)}`)
    }
    assert.deepEqual(problems, [])
  }))

  test(`${size}: nothing is cut off, and the names can be read`, () => visit(size, "/", async page => {
    const seen = await page.evaluate(() => {
      const scale = (document.querySelector("#map") as SVGSVGElement).getScreenCTM()!.a, px = (s: string) => parseFloat(getComputedStyle(document.querySelector(s)!).fontSize) * scale
      return { sideways: document.documentElement.scrollWidth > innerWidth, topic: Math.min(...[...document.querySelectorAll("#map .topic")].map(e => parseFloat(getComputedStyle(e).fontSize) * scale)), tag: px("#map .tag"), out: [...document.querySelectorAll("#map .tag")].filter(e => { const b = e.getBoundingClientRect(); return b.width && (b.left < 0 || b.right > innerWidth || b.top < 0) }).length }
    })
    assert.equal(seen.sideways, false)
    const adrift = await page.evaluate(() => [...document.querySelectorAll("#map .disc")].filter(disc => {
      const a = disc.getBoundingClientRect(), b = disc.parentElement!.querySelector(".icon")!.getBoundingClientRect()
      return Math.hypot(a.x + a.width / 2 - b.x - b.width / 2, a.y + a.height / 2 - b.y - b.height / 2) > 1.5 || b.width > a.width
    }).length)
    assert.equal(adrift, 0, "drawings that are not on their buttons")
    assert.ok(seen.topic >= 9.5 && seen.tag >= 9.5, JSON.stringify(seen))
    assert.equal(seen.out, 0)
  }))

  test(`${size}: the words and buttons round the map are the right size, and none is on top of another`, () => visit(size, "/", async page => {
    for (const path of ["/", "/note?id=NDA%20review.md", "/new", "/?show=skills", "/?q=privacy"]) {
      await page.goto(site.base + path)
      const wrong = await page.evaluate(() => {
        const under = innerWidth < 1180 && scrollY > 0 ? ", .brand, #more, #zoom" : "", out: string[] = [], shown = [...document.querySelectorAll("body :is(a, button, input:not([type=hidden]), textarea, h1)")].filter(e => !e.closest(`#map, .skip${under}`) && getComputedStyle(e).clipPath === "none" && (e as HTMLElement).offsetParent && e.getBoundingClientRect().width > 1)
        for (const i of document.querySelectorAll("body .icon")) if (!i.closest("#map") && i.getBoundingClientRect().width > 20) out.push(`a drawing ${i.getBoundingClientRect().width} wide`)
        for (const b of document.querySelectorAll("button, .button, #side li a")) if (b.getBoundingClientRect().height > 48) out.push(`${b.textContent} is ${b.getBoundingClientRect().height} high`)
        shown.forEach((a, i) => shown.slice(i + 1).forEach(b => {
          const p = a.getBoundingClientRect(), q = b.getBoundingClientRect()
          if (!a.contains(b) && !b.contains(a) && p.left < q.right - 1 && q.left < p.right - 1 && p.top < q.bottom - 1 && q.top < p.bottom - 1) out.push(`${a.textContent || a.id} and ${b.textContent || b.id}`)
        }))
        return out
      })
      assert.deepEqual(wrong, [], path)
    }
  }))

  test(`${size}: a note opens from the map, the list, a link, a clock and a tag, and Back returns`, () => visit(size, "/", async page => {
    await page.locator('.dots a[aria-label="Client workshop"] circle').click()
    await becomes(page, "Client workshop")
    await page.locator('.text a:has-text("Priya Lund")').click()
    await becomes(page, "Priya Lund")
    await page.goBack()
    await becomes(page, "Client workshop")
    await page.locator('.back a').click()
    await becomes(page, "All notes")
    if (size === "tucked") await page.locator("#list").click()
    await page.locator("#panel .notes a").first().click()
    await page.waitForSelector("#panel[data-focus]")
    await page.keyboard.press("0")
    if (size === "phone") {
      assert.equal(await page.locator(".clocks a:visible, .tagged a:visible").count(), 0, "a phone has only the notes")
      await page.evaluate(() => scrollTo(0, 0))
    } else {
      const clock = page.locator(".clocks a").last(), title = (await clock.getAttribute("aria-label"))!.replace(/^Changed .*?: /, "")
      await clock.locator(".disc").click()
      await becomes(page, title)
      await page.keyboard.press("0")
      await page.locator('.tagged a[data-t="prices"] .disc').click()
      await becomes(page, "#prices")
      await page.keyboard.press("0")
    }
    await page.locator(".centre .disc").click()
    await becomes(page, "All notes")
  }))

  test(`${size}: a note can be written, changed, deleted and put back`, () => visit(size, "/", async (page, asked) => {
    const title = `Written on ${size}`, file = join(folder, `${title}.md`)
    await page.locator('a[href="/new"]:visible').first().click()
    await page.fill("#title", title); await page.fill("#text", "- [ ] one\n- [x] two\n\n[[NDA review]]"); await page.fill("#tags", "ideas")
    // Leaving asks first, by Back as well as by a link.
    await page.goBack().catch(() => {})
    await page.waitForTimeout(150)
    assert.deepEqual([asked.times, await page.inputValue("#title")], [1, title])
    await page.locator(".write button").click()
    await becomes(page, title)
    assert.equal(await page.locator(".task .box").count(), 2)
    await page.locator('.actions a:has-text("Edit")').click()
    await page.fill("#text", "mine")
    writeFileSync(file, "theirs")
    await page.locator(".write button").click()
    await page.waitForSelector("[data-unsaved]")
    assert.deepEqual([await page.inputValue("#text"), readFileSync(file, "utf8")], ["mine", "theirs"])
    asked.yes = true
    await page.locator('.write a:has-text("Cancel")').click()
    await becomes(page, title)
    await page.locator('button:has-text("Delete")').click()
    await becomes(page, "All notes")
    if (await page.locator("#more").isVisible()) { await page.evaluate(() => scrollTo(0, 0)); await page.locator("#more").click() }
    await page.locator('#side a[href="/deleted"]').click()
    await page.locator(`#panel .notes a:has-text("${title}")`).click()
    await page.locator('button:has-text("Put this version back")').click()
    await becomes(page, title)
    assert.equal(readFileSync(file, "utf8"), "theirs")
  }))
}) })
