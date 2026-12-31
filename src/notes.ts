import { createHash, randomBytes } from "node:crypto"
import { type Stats, closeSync, constants, fstatSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, unlinkSync, utimesSync, writeFileSync } from "node:fs"
import { basename, dirname, join, sep } from "node:path"
import { DatabaseSync } from "node:sqlite"

export type Note = { id: string; title: string; text: string; tags: string[]; version: string; updated: Date }
/** `stamp` differs when the file has been changed or replaced, unless that was within a moment of `changed`. */
export type Listed = { id: string; mtimeMs: number; changed: number; stamp: string }
export type NewNote = { title: string; text: string; tags?: string[]; source?: string }

const HISTORY = ".history"
/** What Mac, Linux and Windows say when a disk has no hard links. */
const NO_LINKS = ["ENOTSUP", "EOPNOTSUPP", "ENOSYS", "EPERM", "EISDIR"]
const STAMP = /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z(?:-\d+)?$/

/** The time in a history name, such as 2026-12-28T10-15-00-000Z. */
export const timeOf = (at: string) => new Date(at.replace(/^(.{10})T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z.*$/, "$1T$2:$3:$4.$5Z"))

const stampOf = (d: Date) => d.toISOString().replace(/[:.]/g, "-")
const isStamp = (at: string) => STAMP.test(at) && !Number.isNaN(timeOf(at).getTime()) && at.startsWith(stampOf(timeOf(at)))

const told = new Set<string>()
/** Say once, in the window running the brain, that something was left out. */
export function tell(what: string, why: unknown): void {
  if (!told.has(what)) console.error(`Left out, because it cannot be read: ${what} (${(why as Error).message})`)
  told.add(what)
}

const SAYS = {
  missing: "There is no such note.",
  changed: "The note has changed since it was opened.",
  outside: "That is not a note in this folder.",
  invalid: "A note needs a title.",
  big: "That note is too big. The most is 5 MB.",
}

export class NoteError extends Error {
  readonly code: keyof typeof SAYS
  constructor(code: keyof typeof SAYS) {
    super(SAYS[code])
    this.code = code
  }
}

const versionOf = (raw: string) => createHash("sha256").update(raw).digest("hex").slice(0, 32)
/** Windows refuses to open, replace or delete a file at the moment another program uses it. Try again for up to a second. */
function patiently<T>(work: () => T): T {
  for (let tries = 1; ; tries++) {
    try {
      return work()
    } catch (e) {
      if (process.platform !== "win32" || tries === 50 || !["EPERM", "EACCES", "EBUSY"].includes((e as NodeJS.ErrnoException).code ?? "")) throw e
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20)
    }
  }
}

/** Read a file, and refuse a link even if it was put there a moment ago. */
function readReal(path: string): { raw: string; bytes: Buffer; mtime: Date } {
  let file
  try {
    file = patiently(() => openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)))
  } catch (e) {
    throw (e as NodeJS.ErrnoException).code === "ELOOP" ? new NoteError("outside") : e
  }
  try {
    const s = fstatSync(file)
    if (!s.isFile()) throw new NoteError("outside")
    const bytes = readFileSync(file)
    return { raw: bytes.toString("utf8"), bytes, mtime: s.mtime }
  } finally {
    closeSync(file)
  }
}

const listed = (id: string, s: Stats): Listed => ({ id, mtimeMs: s.mtimeMs, changed: Math.max(s.mtimeMs, s.ctimeMs), stamp: `${s.ino} ${s.size} ${s.mtimeMs} ${s.ctimeMs}` })
const isMissing = (e: unknown) => ["ENOENT", "ENOTDIR"].includes((e as NodeJS.ErrnoException).code ?? "")

/** Split a file into its front matter, exactly as written, and the text under it. */
function split(raw: string): { head: string; text: string } {
  const head = /^\uFEFF?---\r?\n(?:[\s\S]*?\r?\n)?---[ \t]*(?:\r?\n|$)(?:[ \t]*\r?\n)*/.exec(raw)?.[0] ?? ""
  return { head, text: raw.slice(head.length) }
}

/** Text as it is stored: no blank lines around it, but the indentation of the first line kept. */
const tidy = (text: string) => text.replace(/\r\n/g, "\n").replace(/^(?:[ \t]*\n)+/, "").trimEnd() + "\n"

/** The words of a line that is a main heading. A # at its end belongs to it, as in C#, unless there is a space before. */
export const headingIn = (line: string) => /^#[ \t]/.test(line) ? line.trimEnd().slice(1).replace(/[ \t]#+$/, "").trim() : ""

/** A name of one line that is not too long to draw. Half an emoji, which some tools leave behind, cannot be put in an address. */
const short = (name: string, most: number) => name.slice(0, most * 4).replace(/\s+/g, " ").trim().slice(0, most).toWellFormed()

/** The same rule for a note that is written, changed or brought in, so that a copy of the notes can always come back. */
const MOST = 5_000_000, MOST_HEAD = 1_000_000
function fits(raw: string): boolean {
  if (raw.length * 4 <= MOST_HEAD) return true
  const { head, text } = split(raw)
  return Buffer.byteLength(head) <= MOST_HEAD && Buffer.byteLength(text.replaceAll("\r\n", "\n").trimEnd()) <= MOST
}

function plain(value: string): string {
  const v = value.trim()
  if (v.length > 1 && v.startsWith('"') && v.endsWith('"')) {
    try { return String(JSON.parse(v)) } catch { return v.slice(1, -1) }
  }
  return v.length > 1 && v.startsWith("'") && v.endsWith("'") ? v.slice(1, -1).replaceAll("''", "'") : v
}

/** Read one property. This knows the forms notes apps write, not the whole of YAML. */
function property(head: string, name: string): string[] {
  const lines = head.split(/\r?\n/)
  const at = lines.findIndex(l => l.toLowerCase().startsWith(name + ":"))
  if (at < 0) return []
  const value = lines[at].slice(name.length + 1).slice(0, 10_000).trim()
  if (value.startsWith("[") && value.endsWith("]"))
    return (value.slice(1, -1).match(/"(?:\\.|[^"\\])*"|'(?:''|[^'])*'|[^,]+/g) ?? []).map(plain).filter(Boolean)
  if (value) return [plain(value)]
  const items = []
  for (const l of lines.slice(at + 1)) {
    const item = /^\s*-\s+(.*)$/.exec(l)
    if (!item) break
    items.push(plain(item[1]))
  }
  return items
}

function titleOf(id: string, head: string, text: string): string {
  return short(property(head, "title")[0] ?? "", 1000) || short(headingIn(text.slice(0, 2000).trimStart().split("\n")[0]), 1000) || basename(id, ".md").toWellFormed()
}

function fileName(title: string): string {
  let name = title.normalize("NFC").replace(/[\p{Cc}<>:"/\\|?*#^[\]]+/gu, " ").replace(/\s+/g, " ").trim().replace(/^[. ]+|[. ]+$/g, "")
  while (Buffer.byteLength(name) > 120) name = [...name].slice(0, -1).join("").trim()
  // Windows keeps these names for itself.
  return !name || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name) ? `Note ${name}`.trim() : name
}

/** The only code that touches the notes folder. */
export class NoteStore {
  readonly folder: string
  /** Notes changed here since the index last looked. It is true when the name is exactly that of the file. */
  readonly touched = new Map<string, boolean>()
  readonly #sole: boolean
  #locked = false
  /** `sole` says that no other program changes these notes. A cloud's shared disk has no locks to ask. */
  constructor(folder: string, sole = false) {
    this.folder = realpathSync(folder)
    this.#sole = sole
  }

  /** What `list` says, for one note. */
  look(id: string): Listed | undefined {
    const s = lstatSync(this.#path(id), { throwIfNoEntry: false })
    return s && listed(id, s)
  }

  /** Every note as it is. If one cannot be read this fails, because a copy that lacks a note must not look whole. */
  everything(): { id: string; bytes: Buffer; changed: Date }[] {
    return this.#walk("", "", true).map(({ id }) => ({ id, ...this.file(id) }))
  }

  /** The file as it is, to be copied somewhere else. */
  file(id: string): { bytes: Buffer; changed: Date } {
    const { bytes, mtime } = readReal(this.#path(id))
    return { bytes, changed: mtime }
  }

  /** Put in a note from somewhere else, as it is. A note that is here already is never replaced. */
  bring(id: string, bytes: Buffer, changed?: Date): "new" | "same" | "taken" {
    const path = this.#path(id)
    if (!fits(bytes.toString("utf8"))) throw new NoteError("big")
    if (!this.#write(path, bytes)) return this.file(id).bytes.equals(bytes) ? "same" : "taken"
    if (changed && changed.getTime() > 0 && changed.getTime() < Date.now()) utimesSync(path, changed, changed)
    this.touched.set(id, true)
    return "new"
  }

  /** Remove a note and keep nothing of it. This is for a note made to test with. */
  discard(id: string, version: string): void {
    this.#current(id, version)
    rmSync(this.#path(id))
    this.touched.set(id, false)
  }

  list(): Listed[] {
    return this.#walk("", "").sort((a, b) => a.id < b.id ? -1 : 1)
  }

  read(id: string): Note {
    try {
      const { raw, mtime } = readReal(this.#path(id))
      return this.#note(id, raw, mtime)
    } catch (e) {
      throw isMissing(e) ? new NoteError("missing") : e
    }
  }

  add({ title, text, tags = [], source }: NewNote): Note {
    title = title.toWellFormed().replace(/\s+/g, " ").trim()
    if (!title) throw new NoteError("invalid")
    const kept = tags.map(t => t.trim()).filter(Boolean)
    const head = ["---", `title: ${JSON.stringify(title)}`, `created: ${new Date().toISOString()}`,
      ...kept.length ? [`tags: [${kept.map(t => JSON.stringify(t)).join(", ")}]`] : [],
      ...source?.trim() ? [`source: ${JSON.stringify(source.trim())}`] : [], "---", "", ""].join("\n")
    if (!fits(head + tidy(text))) throw new NoteError("big")
    const name = fileName(title)
    for (let n = 1; ; n++) {
      const id = n === 1 ? `${name}.md` : `${name} ${n}.md`
      if (!this.#write(this.#path(id), head + tidy(text))) continue
      this.touched.set(id, true)
      return this.read(id)
    }
  }

  update(id: string, text: string, version: string): Note {
    return this.#alone(() => {
      const path = this.#path(id), raw = this.#current(id, version)
      const next = split(raw).head + (raw.includes("\r\n") ? tidy(text).replaceAll("\n", "\r\n") : tidy(text))
      if (next !== raw) {
        if (!fits(next)) throw new NoteError("big")
        this.#keep(id, raw)
        this.#write(path, next, () => this.#current(id, version))
        this.touched.set(id, false)
      }
      return this.read(id)
    })
  }

  remove(id: string, version: string): void {
    this.#alone(() => {
      const path = this.#path(id)
      this.#keep(id, this.#current(id, version))
      patiently(() => {
        this.#current(id, version)
        unlinkSync(path)
      })
      this.touched.set(id, false)
    })
  }

  /** When each earlier version was replaced, newest first. */
  history(id: string): string[] {
    this.#path(id)
    try {
      return readdirSync(this.#kept(id), { withFileTypes: true }).filter(e => e.isFile() && e.name.endsWith(".md")).map(e => e.name.slice(0, -3)).filter(isStamp).sort().reverse()
    } catch (e) {
      if (isMissing(e)) return []
      throw e
    }
  }

  earlier(id: string, at: string): Note {
    if (!this.history(id).includes(at)) throw new NoteError("missing")
    const { raw, mtime } = readReal(join(this.#kept(id), `${at}.md`))
    return this.#note(id, raw, mtime)
  }

  /** Put an earlier version back over the version given, or over nothing when that is "". */
  restore(id: string, at: string, version: string): Note {
    if (!this.history(id).includes(at)) throw new NoteError("missing")
    return this.#alone(() => {
      const path = this.#path(id), old = readReal(join(this.#kept(id), `${at}.md`)).raw
      if (version) {
        this.#keep(id, this.#current(id, version))
        this.#write(path, old, () => this.#current(id, version))
      } else if (!this.#write(path, old)) throw new NoteError("changed")
      this.touched.set(id, false)
      return this.read(id)
    })
  }

  /** Notes that are gone but still have an earlier version. */
  deleted(): string[] {
    const here = new Set(this.list().map(n => n.id)), found: string[] = []
    const look = (rel: string) => {
      let entries
      try { entries = readdirSync(this.#inside([HISTORY, ...rel ? rel.split("/") : []], "folder"), { withFileTypes: true }) } catch { return }
      for (const e of entries) {
        if (!e.isDirectory() || e.name.startsWith(".")) continue
        const id = rel ? `${rel}/${e.name}` : e.name
        try {
          if (id.endsWith(".md") && !here.has(id) && this.history(id).length) found.push(id)
        } catch (why) {
          tell(`${HISTORY}/${id}`, why)
        }
        look(id)
      }
    }
    look("")
    return found.sort()
  }

  #note(id: string, raw: string, updated: Date): Note {
    const { head, text } = split(raw)
    const tags = property(head, "tags").flatMap(t => t.split(/,\s*/)).map(t => short(t.replace(/^#/, ""), 100)).filter(Boolean).slice(0, 100)
    return { id, title: titleOf(id, head, text), text: text.trimEnd(), tags, version: versionOf(raw), updated }
  }

  #current(id: string, version: string): string {
    let raw
    try { raw = readReal(this.#path(id)).raw } catch (e) { throw isMissing(e) ? new NoteError("missing") : e }
    if (versionOf(raw) !== version) throw new NoteError("changed")
    return raw
  }

  /** The file for a note, once every folder on the way is shown to be a real one inside the notes folder. */
  #path(id: string): string {
    const parts = id.split("/")
    if (!id.endsWith(".md") || /[\\\0]/.test(id) || parts.some(p => !p || p.startsWith("."))) throw new NoteError("outside")
    if (sep === "\\" && id.includes(":")) throw new NoteError("outside")
    return this.#inside(parts, "file")
  }

  /** The folder that holds the earlier versions of a note. */
  #kept(id: string): string {
    return this.#inside([HISTORY, ...id.split("/")], "folder")
  }

  /** Follow the parts from the notes folder, and refuse if any that exists is a link or the wrong kind of thing. */
  #inside(parts: string[], last: "file" | "folder"): string {
    let path = this.folder
    // Each system says something else about a name that is too long, and most say it too late.
    if (parts.some(p => p.length > 255)) throw new NoteError("outside")
    for (const [i, part] of parts.entries()) {
      path = join(path, part)
      let found: Stats
      try {
        found = lstatSync(path)
      } catch (e) {
        if (isMissing(e)) continue
        if ((e as NodeJS.ErrnoException).code === "ENAMETOOLONG") throw new NoteError("outside")
        throw e
      }
      if (i === parts.length - 1 && last === "file" ? !found.isFile() : !found.isDirectory()) throw new NoteError("outside")
    }
    return path
  }

  /** Do the work while no other program using this code changes a note. SQLite's lock ends by itself if a program crashes. */
  #alone<T>(work: () => T): T {
    if (this.#locked || this.#sole) return work()
    const lock = this.#inside([HISTORY, ".lock"], "file")
    mkdirSync(dirname(lock), { recursive: true, mode: 0o700 })
    const db = new DatabaseSync(lock)
    try {
      db.exec("pragma busy_timeout = 10000; begin immediate")
      this.#locked = true
      return work()
    } finally {
      this.#locked = false
      db.close()
    }
  }

  #keep(id: string, raw: string): void {
    const folder = this.#kept(id), at = stampOf(new Date())
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    for (let n = 1; !this.#write(join(folder, n === 1 ? `${at}.md` : `${at}-${n}.md`), raw); n++);
  }

  /** Put a whole file in place in one step. `still` is asked before each try whether the file there may be replaced. Without it, say false if the name is taken, and change nothing. */
  #write(path: string, raw: string | Buffer, still?: () => void): boolean {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    const half = join(dirname(path), `.${randomBytes(8).toString("hex")}.tmp`)
    try {
      writeFileSync(half, raw, { flag: "wx", mode: 0o600 })
      if (still) patiently(() => {
        still()
        renameSync(half, path)
      })
      else if (!this.#publish(half, path)) return false
      return true
    } finally {
      rmSync(half, { force: true })
    }
  }

  /** Give a finished file its name, unless the name is taken. */
  #publish(half: string, path: string): boolean {
    const taken = (e: unknown) => (e as NodeJS.ErrnoException).code === "EEXIST"
    try {
      linkSync(half, path)
      return true
    } catch (e) {
      if (taken(e)) return false
      if (!NO_LINKS.includes((e as NodeJS.ErrnoException).code ?? "")) throw e
    }
    // Some disks, such as exFAT, have no hard links. There, make the file only if the name is free, and write in that
    // same open file, so that what another program puts under the name is never replaced.
    return this.#alone(() => {
      let file: number
      try {
        file = openSync(path, "wx", 0o600)
      } catch (e) {
        if (taken(e)) return false
        throw e
      }
      try {
        writeFileSync(file, readFileSync(half))
        return true
      } catch (e) {
        // A full disk, perhaps. Take away the part that was written, but only if nothing else is in the file.
        const now = lstatSync(path, { throwIfNoEntry: false })
        if (now?.isFile() && now.ino === fstatSync(file).ino) {
          const there = readFileSync(path)
          if (there.equals(readFileSync(half).subarray(0, there.length))) rmSync(path, { force: true })
        }
        throw e
      } finally {
        closeSync(file)
      }
    })
  }

  #walk(rel: string, under: string, strict = false): Listed[] {
    const found: Listed[] = []
    let entries
    try {
      entries = readdirSync(join(this.folder, rel), { withFileTypes: true })
    } catch (e) {
      if (!rel || strict) throw e
      if (!isMissing(e)) tell(under, e)
      return found
    }
    for (const e of entries) {
      if (e.name.startsWith(".") || e.name === "node_modules") continue
      if (e.isDirectory()) found.push(...this.#walk(join(rel, e.name), `${under}${e.name}/`, strict))
      else if (e.isFile() && e.name.endsWith(".md")) {
        try {
          found.push(listed(under + e.name, lstatSync(join(this.folder, rel, e.name))))
        } catch (gone) {
          if (strict) throw gone
          if (!isMissing(gone)) tell(under + e.name, gone)
        }
      }
    }
    return found
  }
}
