import { readdirSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

/** Something an AI tool on this computer has been taught to do. */
export type Skill = { name: string; about: string }

const inside = (folder: string): string[] => { try { return readdirSync(folder).filter(n => !n.startsWith(".")).map(n => join(folder, n)) } catch { return [] } }

/** The name and the description at the top of a skill. The rest of it is not read into the page. */
export function readSkill(text: string, folder: string): Skill {
  const top = /^\uFEFF?---\r?\n([^]*?)\r?\n---/.exec(text)?.[1] ?? ""
  const value = (key: string) => {
    const [, first, more] = new RegExp(`^${key}:[ \\t]*(.*)((?:\\r?\\n[ \\t]+.*)*)`, "m").exec(top) ?? ["", "", ""]
    return [first.replace(/^[>|][+-]?$/, ""), ...more.split("\n")].map(l => l.trim()).filter(Boolean).join(" ").replace(/^(["'])(.*)\1$/, "$2")
  }
  return { name: (value("name") || folder).slice(0, 80), about: value("description").slice(0, 1500) }
}

/** Skills in the folders where Claude Code and Codex keep them. They are only read. */
export function findSkills(home = homedir()): Skill[] {
  const plugins = inside(join(home, ".claude/plugins/cache")).flatMap(inside).flatMap(inside).map(version => join(version, "skills"))
  const found = new Map<string, Skill>()
  for (const folder of [".claude/skills", ".codex/skills", ".agents/skills"].map(f => join(home, f)).concat(plugins).flatMap(inside)) {
    try {
      const skill = readSkill(readFileSync(join(folder, "SKILL.md"), "utf8"), folder.split(/[\\/]/).at(-1)!)
      if (!found.has(skill.name)) found.set(skill.name, skill)
    } catch { /* not a skill */ }
  }
  return [...found.values()].sort((a, b) => a.name < b.name ? -1 : 1)
}

/** Look again now and then, not on every page. */
export function skillsNow(find = findSkills, every = 60_000): () => Skill[] {
  let seen: Skill[] = [], at = -Infinity
  return () => {
    if (Date.now() - at > every) { seen = find(); at = Date.now() }
    return seen
  }
}
