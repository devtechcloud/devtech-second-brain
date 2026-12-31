import assert from "node:assert/strict"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, test } from "node:test"
import { Brain } from "../src/brain.ts"
import { startWeb } from "../src/web.ts"

// Whatever is in one note, the others stay within reach. The brain has one thread, so a slow note stops everything.
const folder = mkdtempSync(join(tmpdir(), "brain-")), brain = new Brain(folder), web = await startWeb(brain, 0)
after(() => web.close())
const put = (name: string, text: string) => writeFileSync(join(folder, `${name}.md`), text), many = (s: string, n: number) => s.repeat(n)
put("Plain", "zebra and others, [[Mill]]")

const NOTES: Record<string, string> = {
  "half an emoji in a tag": '---\ntags: ["\\ud83d", "ok"]\n---\nzebra', "half an emoji in a title": '---\ntitle: "a \\ud83d"\n---\nzebra',
  "a very long title": `---\ntitle: ${many("t", 200_000)}\n---\nzebra`, "a very long tag": `---\ntags: ${many("t", 200_000)}\n---\nzebra`,
  "very many tags": `---\ntags: [${many("a,", 50_000)}]\n---\nzebra`, "open quotation marks": `---\ntags: [${many("'", 100_001)}, ${many('"\\', 50_000)}]\n---\nzebra`,
  "spaces in a heading": `# a${many(" ", 100_000)}x\nzebra`, "signs in a heading": `# a${many(" #", 50_000)}x\nzebra`,
  "blank lines": `zebra${many("\n", 100_000)}x`, "spaces": `zebra${many(" ", 100_000)}x`, "dashes": `zebra ${many("-", 100_000)} x`, "brackets": `zebra [[a]]${many("[", 100_000)}`,
  "bars": `zebra ${many(" | ", 40_000)}`, "a very long word": `zebra${many("x", 300_000)}`,
}
test("one odd note does not break or slow down the page", async () => {
  for (const [what, text] of Object.entries(NOTES)) {
    put("Odd", text)
    for (const path of ["/", "/note?id=Odd.md", "/?q=zebra", "/new"]) {
      const from = performance.now(), answer = await fetch(new URL(path, web.url)), body = await answer.text(), took = performance.now() - from
      assert.equal(answer.status, 200, `${what}, ${path}`)
      assert.match(body, /Plain/, `${what}, ${path}`)
      assert.ok(took < 1500, `${what}, ${path}: ${Math.round(took)} ms`)
    }
  }
})

test("a heading keeps a sign that belongs to it", () => {
  const title = (text: string) => { put("Odd", text); return brain.store.read("Odd.md").title }
  assert.deepEqual(["# C#", "# Mill ##", "#   Mill  ", "# Mill #\r\nx", "#Mill", "# #"].map(title), ["C#", "Mill", "Mill", "Mill", "Odd", "Odd"])
})
