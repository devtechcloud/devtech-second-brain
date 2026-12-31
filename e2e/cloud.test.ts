/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, before, test } from "node:test"
import { type Browser, type Dialog, type Page, chromium } from "playwright-core"
import { Brain } from "../src/brain.ts"
import { EXAMPLE } from "../src/examples.ts"
import { startWeb } from "../src/web.ts"
import { DOOR, OTHER, OWNER, azure, portOf } from "../tests/azure.ts"
import { SIZES, becomes, heading } from "./site.ts"

// The brain as it runs in Azure, behind a stand-in for the sign-in there.
const temp = () => mkdtempSync(join(tmpdir(), "brain-e2e-")), brain = new Brain(temp(), true)
const ALL = { ...SIZES, side: [844, 390] } as const
type Size = keyof typeof ALL
let browser: Browser, web: Awaited<ReturnType<typeof startWeb>>, front: Awaited<ReturnType<typeof azure>>, port = 0
/** Stands where Microsoft's page does, at another address, as it is in life. */
/** Everything that was sent to bring notes in. */
let heard = ""
const login = createServer((_, res) => res.writeHead(200, { "content-type": "text/html" }).end("<h1>Sign in</h1>"))
before(async () => {
  for (const note of EXAMPLE) brain.store.add(note)
  port = await portOf()
  web = await startWeb(brain, port, { door: DOOR, folder: "" })
  await new Promise<void>(done => login.listen(0, "127.0.0.1", done))
  front = await azure(port, { hear: (path, part) => { if (path === "/bring") heard += part.toString("latin1") }, login: `http://127.0.0.1:${(login.address() as AddressInfo).port}/` })
  // Nothing here may reach the internet.
  browser = await chromium.launch({ channel: "chrome", args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"] })
})
after(async () => { await browser?.close(); front?.close(); login.close(); await web?.close() })

let answers = (d: Dialog) => d.accept()
async function visit(size: Size, who: string, path: string, act: (page: Page) => Promise<void>): Promise<void> {
  const [width, height] = ALL[size], context = await browser.newContext({ viewport: { width, height }, hasTouch: ["ipad", "phone", "side"].includes(size), reducedMotion: "reduce" })
  if (who) await context.addCookies([{ name: "who", value: who, url: front.base }])
  await context.addInitScript(() => localStorage.setItem("list", "open"))
  const page = await context.newPage(), wrong: string[] = []
  page.setDefaultTimeout(10_000)
  page.on("pageerror", e => wrong.push(String(e)))
  page.on("dialog", d => void (d.type() === "beforeunload" ? wrong.push("it wanted to leave the page") && d.dismiss() : answers(d)))
  await page.goto(front.base + path)
  try { await act(page) } finally { await context.close() }
  assert.deepEqual(wrong, [])
}

test("a stranger is sent to sign in, and somebody else sees nothing", async () => {
  await visit("phone", "", "/", async page => assert.equal(await page.locator("h1").innerText(), "Sign in"))
  await visit("phone", OTHER, "/", async page => {
    assert.match(await page.locator("body").innerText(), /belongs to somebody else/)
    assert.equal(await page.locator("#map").count(), 0)
    assert.equal(await page.evaluate(() => innerWidth), 390, "it is laid out for a phone")
    await page.locator("a.button").click()
    await page.waitForURL(/logout\/complete/)
  })
})

for (const size of ["desktop", "ipad", "phone"] as const) test(`the owner can write a note, find it and sign out, on ${size}`, () => visit(size, OWNER, "/", async page => {
  await page.waitForSelector("#map")
  await page.locator('a[href="/new"]:visible').first().click()
  await becomes(page, "New note")
  await page.fill("#title", `From ${size}`); await page.fill("#text", `kumquat ${size}`)
  await page.locator(".write button").click()
  await becomes(page, `From ${size}`)
  if (size !== "desktop") await page.locator(".back a").click()
  await page.fill("#search input", `kumquat ${size}`)
  await page.waitForFunction(() => /Notes about/.test(document.querySelector("#panel h1")!.textContent!))
  assert.match(await page.locator("#panel").innerText(), new RegExp(`From ${size}`))
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "nothing runs off the side")
  if (size !== "desktop") { await page.evaluate(() => scrollTo(0, 0)); await page.locator("#more").click() }
  const out = page.locator('a[href="/.auth/logout"]:visible')
  assert.equal(await out.count(), 1)
  await out.click()
  await page.waitForURL(/logout\/complete/)
}))

test("when the sign-in runs out while somebody writes, the text stays and can be saved after", () => visit("phone", OWNER, "/new", async page => {
  await page.fill("#title", "Long thought"); await page.fill("#text", "I would hate to lose this")
  await page.context().clearCookies()
  await page.locator(".write button").click()
  await page.waitForSelector("#again")
  assert.match(await page.locator("#again").innerText(), /signed out/)
  assert.equal(await page.inputValue("#text"), "I would hate to lose this")
  assert.equal(await page.locator("#again a").getAttribute("target"), "_blank")
  for (const part of ["#again a", "#title"]) assert.ok((await page.locator(part).boundingBox())!.height >= 44, part)
  await page.context().addCookies([{ name: "who", value: OWNER, url: front.base }])
  await page.waitForSelector("#again", { state: "detached", timeout: 9000 })
  await page.locator(".write button").click()
  await becomes(page, "Long thought")
}))

test("a folder of notes comes in with its folders and dates, and a copy can be taken", () => visit("desktop", OWNER, "/bring", async page => {
  const vault = join(temp(), "Vault"), then = new Date("2025-05-06T07:08:09Z")
  mkdirSync(join(vault, "People"), { recursive: true })
  for (const [name, text] of [["People/Ana.md", "Likes tea"], ["Plan.md", "See [[Ana]]"], ["photo.png", "x"]]) { writeFileSync(join(vault, name), text); utimesSync(join(vault, name), then, then) }
  await page.setInputFiles("#whole", vault)
  heard = ""
  await page.locator(".bring .actions button").click()
  await becomes(page, "Brought in 2 notes")
  assert.match(heard, /People\/Ana\.md/)
  assert.doesNotMatch(heard, /photo/, "only the notes leave the computer")
  assert.equal(brain.store.read("People/Ana.md").text, "Likes tea")
  assert.equal(brain.store.read("Plan.md").updated.getTime(), then.getTime())
  assert.equal(await page.locator('.dots a[aria-label="Ana"]').count(), 1, "the map has it at once")
  const waiting = page.waitForEvent("download")
  await page.locator('a[href="/copy"]:visible').click()
  assert.match((await waiting).suggestedFilename(), /^second-brain-.*\.zip$/)
  assert.equal(await heading(page), "Brought in 2 notes")
}))

test("signed out while writing: a copy or a sign-out never takes the text away", () => visit("desktop", OWNER, "/new", async page => {
  await page.fill("#text", "Still mine")
  answers = d => d.dismiss()
  try { await page.locator('#side a[href^="/.auth/"]').click() } finally { answers = d => d.accept() }
  assert.equal(await page.inputValue("#text"), "Still mine")
  await page.context().clearCookies()
  await page.locator('#side a[href="/copy"]').click()
  await page.waitForSelector("#again")
  assert.match(await page.locator("#again").innerText(), /signed out.*typed is still here/s)
  assert.equal(await page.inputValue("#text"), "Still mine")
  await page.fill("#text", "")
}))

test("another account in the same browser is told apart from a lost connection", () => visit("desktop", OWNER, "/", async page => {
  await page.context().addCookies([{ name: "who", value: OTHER, url: front.base }])
  await page.locator(".notes a").first().click()
  await page.waitForSelector("#again")
  assert.match(await page.locator("#again").innerText(), /signed in as somebody else/)
  assert.equal(new URL(page.url()).pathname, "/", "the address still says what is on the page")
  assert.equal(await heading(page), "All notes")
}))

test("a search that failed says nothing once another page is open", { timeout: 30_000 }, () => visit("desktop", OWNER, "/", async page => {
  let answer = () => {}, asked = () => {}
  const asking = new Promise<void>(done => asked = done)
  await page.route("**/?q=contract", route => route.abort())
  await page.route("**/key", async route => { asked(); await new Promise<void>(done => answer = done); await route.fulfill({ status: 502, body: "Bad gateway" }) }, { times: 1 })
  await page.locator("#search input").evaluate(e => { const f = e as HTMLInputElement; f.focus(); f.value = "contract"; f.form!.requestSubmit() })
  await asking
  await page.locator('#side .kinds a:has-text("Playbooks")').click()
  await becomes(page, "Playbooks")
  const told = page.waitForResponse("**/key")
  answer()
  await (await told).finished()
  await page.waitForTimeout(200)
  assert.equal(await page.locator("#again").count(), 0)
}))

test("files that were chosen stay chosen when the brain is away and a note arrives", () => visit("side", OWNER, "/", async page => {
  await page.locator("#more").click()
  await page.locator('#side a[href="/bring"]').click()
  await becomes(page, "Bring notes in")
  await page.waitForFunction(() => { const { top } = document.querySelector("#panel h1")!.getBoundingClientRect(); return top >= 0 && top < innerHeight })
  await page.setInputFiles("#some", { name: "Later.md", mimeType: "text/markdown", buffer: Buffer.from("x") })
  await page.route("**/bring", route => route.fulfill({ status: 502, body: "Bad gateway" }))
  await page.route("**/key", route => route.fulfill({ status: 502, body: "Bad gateway" }))
  await page.locator(".bring .actions button").click()
  await page.waitForSelector("#again", { timeout: 2000 })
  assert.doesNotMatch(await page.locator("#again").innerText(), /typed/)
  brain.store.add({ title: `Arrived ${Date.now()}`, text: "from an AI tool" })
  await page.unroute("**/key"); await page.unroute("**/bring")
  await page.waitForSelector("#again", { state: "detached", timeout: 9000 })
  await page.waitForFunction(() => /Arrived/.test(document.querySelector("#map")!.innerHTML))
  assert.equal(await page.evaluate(() => (document.querySelector("#some") as HTMLInputElement).files!.length), 1)
}))

test("a folder is not sent before the script that leaves out the rest is there", async () => {
  const context = await browser.newContext(), page = await context.newPage()
  try {
    await context.addCookies([{ name: "who", value: OWNER, url: front.base }])
    await page.route(/app\.js/, route => route.abort())
    await page.goto(`${front.base}/bring`)
    assert.ok(await page.locator(".bring button").isDisabled())
  } finally { await context.close() }
  const plain = await browser.newContext({ javaScriptEnabled: false }), without = await plain.newPage()
  try {
    await plain.addCookies([{ name: "who", value: OWNER, url: front.base }])
    await without.goto(`${front.base}/bring`)
    await without.setInputFiles("#some", { name: "Plain way.md", mimeType: "text/markdown", buffer: Buffer.from("x") })
    assert.match(await without.locator(".bring").innerText(), /sends every file you choose/)
    await without.locator(".bring button:visible").click()
    assert.equal(await heading(without), "Brought in 1 note")
  } finally { await plain.close() }
})
