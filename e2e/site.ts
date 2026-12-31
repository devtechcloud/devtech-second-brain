/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { type Browser, type Page, chromium } from "playwright-core"
import { Brain } from "../src/brain.ts"
import { EXAMPLE, EXAMPLE_SKILLS } from "../src/examples.ts"
import { startWeb } from "../src/web.ts"

/** On `tucked` the list of notes is put away, as it is when somebody comes for the first time. */
export const SIZES = { desktop: [1440, 900], tucked: [1440, 900], short: [1440, 600], laptop: [1180, 820], ipad: [820, 1180], phone: [390, 844] } as const
export type Size = keyof typeof SIZES
export type { Page }
type Act = (page: Page, asked: { times: number; yes: boolean }) => Promise<void>

/** The example brain in a folder of its own, its page, and a browser to look at it with. */
export class Site {
  readonly folder = mkdtempSync(join(tmpdir(), "brain-e2e-"))
  readonly brain = new Brain(this.folder)
  browser!: Browser
  base = ""
  #web!: Awaited<ReturnType<typeof startWeb>>

  async open(): Promise<void> {
    for (const note of EXAMPLE) this.brain.store.add(note)
    await this.start()
    this.browser = await chromium.launch({ channel: "chrome" })
  }
  async start(port = 0): Promise<void> {
    this.#web = await startWeb(this.brain, port, { skills: () => EXAMPLE_SKILLS })
    this.base = this.#web.url.slice(0, -1)
  }
  stop = () => this.#web.close()
  async close(): Promise<void> { await this.browser?.close(); await this.stop() }

  /** Open a page, do something with it, and check that nothing went wrong and nothing outside was asked for. */
  async visit(size: Size, path: string, act: Act, motion: "reduce" | "no-preference" = "reduce"): Promise<void> {
    const [width, height] = SIZES[size], context = await this.browser.newContext({ viewport: { width, height }, hasTouch: size === "ipad" || size === "phone", reducedMotion: motion })
    if (size !== "tucked") await context.addInitScript(() => { if (localStorage.getItem("list") === null) localStorage.setItem("list", "open") })
    const page = await context.newPage(), asked = { times: 0, yes: false }, wrong: string[] = []
    page.setDefaultTimeout(10_000)
    page.on("dialog", d => { asked.times++; void (asked.yes ? d.accept() : d.dismiss()) })
    page.on("pageerror", e => wrong.push(String(e)))
    page.on("console", m => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) wrong.push(m.text()) })
    page.on("request", r => { if (!r.url().startsWith(this.base) && !r.url().startsWith("data:")) wrong.push(`asked for ${r.url()}`) })
    await page.goto(this.base + path)
    await page.waitForSelector("#map", { state: "attached" })
    try { await act(page, asked) } finally { await context.close() }
    assert.deepEqual(wrong, [])
  }
}
export const heading = (page: Page) => page.locator("#panel h1").textContent()
export const becomes = (page: Page, text: string) => page.waitForFunction(t => document.querySelector("#panel h1")?.textContent === t, text, { timeout: 7000 })
