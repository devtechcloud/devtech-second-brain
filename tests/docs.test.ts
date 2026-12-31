import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

const ROOT = fileURLToPath(new URL("..", import.meta.url)), SKILL = ".claude/skills/second-brain-setup/SKILL.md"
const text = (name: string) => readFileSync(join(ROOT, name), "utf8").replaceAll("\r\n", "\n")

test("the commands people are told to run exist", () => {
  const help = execFileSync(process.execPath, [join(ROOT, "src/cli.ts"), "help"], { encoding: "utf8" })
  const real = new Set([...help.matchAll(/^  (\w+) /gm)].map(m => m[1]))
  assert.deepEqual([...real].sort(), ["check", "cloud", "demo", "init", "mcp", "serve"])
  for (const name of ["README.md", SKILL]) {
    const used = [...text(name).matchAll(/src\/cli\.ts"? (\w+)/g)].map(m => m[1])
    assert.ok(used.length > 2, name)
    for (const u of used) assert.ok(real.has(u), `${name} says ${u}`)
  }
})

test("links to files lead somewhere, and the setup helper can be found", () => {
  for (const name of ["README.md", "AGENTS.md", SKILL])
    for (const [, to] of text(name).matchAll(/\]\((?!https?:)([^)#]+)\)/g)) assert.ok(existsSync(join(ROOT, dirname(name), to)), `${name}: ${to}`)
  assert.match(text(SKILL), /^---\nname: second-brain-setup\ndescription: Use when .+\n---\n/)
  assert.match(text("CLAUDE.md"), /@AGENTS\.md/)
})

test("the Node version is the same everywhere", () => {
  const { engines } = JSON.parse(text("package.json"))
  for (const name of ["README.md", SKILL]) assert.ok(text(name).includes(engines.node.replace(">=", "") + " or later"), name)
  assert.ok(text(".github/workflows/tests.yml").includes(`node-version: ${engines.node.replace(">=", "")}`))
})
