import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { iconFor } from "../src/icons.ts"
import { findSkills, readSkill, skillsNow } from "../src/skills.ts"

test("a skill's name and description are read, on one line or several", () => {
  assert.deepEqual(readSkill('---\nname: bake\ndescription: "Bakes: bread"\n---\nSECRET', "x"), { name: "bake", about: "Bakes: bread" })
  assert.deepEqual(readSkill("---\r\nname: bake\r\ndescription: >-\r\n  One\r\n  two\r\nother: y\r\n---\r\n", "x"), { name: "bake", about: "One two" })
  assert.deepEqual(readSkill("no top", "folder"), { name: "folder", about: "" })
})

test("skills are found where the tools keep them, once each", () => {
  const home = mkdtempSync(join(tmpdir(), "home-"))
  const put = (folder: string, name: string) => { mkdirSync(join(home, folder), { recursive: true }); writeFileSync(join(home, folder, "SKILL.md"), `---\nname: ${name}\ndescription: d\n---\n`) }
  assert.deepEqual(findSkills(home), [])
  put(".claude/skills/b", "b"); put(".codex/skills/b", "b"); put(".agents/skills/a", "a"); put(".claude/plugins/cache/shop/kit/1.0/skills/c", "c")
  mkdirSync(join(home, ".claude/skills/empty"))
  assert.deepEqual(findSkills(home).map(s => s.name), ["a", "b", "c"])
})

test("the folders are not searched for every page", () => {
  let looked = 0
  const now = skillsNow(() => { looked++; return [] })
  now(); now()
  assert.equal(looked, 1)
})

test("a tag gets a drawing that suits it, or a plain label", () => {
  assert.deepEqual(["Prices", "weekly", "allergens", "zzz"].map(iconFor), ["banknote", "calendar-days", "shield-check", "tag"])
})
