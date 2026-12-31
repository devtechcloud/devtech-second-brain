import { DatabaseSync, type SQLInputValue } from "node:sqlite"
import { randomUUID } from "node:crypto"
import { basename } from "node:path"
import { type Link, linksIn } from "./markdown.ts"
import { NoteError, NoteStore, tell } from "./notes.ts"

/** In `snippet`, the words that matched sit between \u0001 and \u0002. */
export type Hit = { id: string; title: string; snippet: string; tags: string[]; updated: Date }
/** The notes and how they link. Everything here is numbered by its place in its list. */
export type Graph = {
  key: string
  dots: { id: string; title: string; topic: number; near: number[]; updated: Date }[]
  links: [number, number][]
  /** `group` marks the two made here: notes without a topic, and the smaller topics together. */
  topics: { name: string; count: number; group?: "none" | "other" }[]
  tags: { name: string; dots: number[] }[]
  /** Titles that notes link to and nobody has written yet. */
  wanted: { title: string; from: number[] }[]
}
type Seen = { row: number | bigint; stamp: string; version: string; title: string; tags: string[]; updated: Date; links: Link[] }
type Row = { id: string; title: string; snippet: string; tags: string; mtime: number }

const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}ー]/u

/** Split at spaces and East Asian punctuation, and take other punctuation off the ends, but keep what matters in 100%, C# and 1.5. */
const parts = (query: string) => query.replace(/[、。！？，；：「」『』【】（）《》〈〉…・]|(?<!\p{N})[,;!?]|[,;!?](?!\p{N})/gu, " ")
  // Between two words written without spaces, a colon, a full stop, a bracket or a quotation mark parts them as well.
  .replace(new RegExp(`(?<=${UNSPACED.source})[:./|()\\[\\]{}"'“”‘’«»](?=\\S)|(?<=\\S)[:./|()\\[\\]{}"'“”‘’«»](?=${UNSPACED.source})`, "gu"), " ")
  // A dash does so only between two of them, because -7 is a number.
  .replace(new RegExp(`(?<=${UNSPACED.source})\\p{Pd}+(?=${UNSPACED.source})`, "gu"), " ").split(/\s+/)
  .map(w => w.replace(/^(?:(?![%#@&*]|[-.][\p{L}\p{N}])\p{P})+|(?:(?![%#@&*])\p{P})+$/gu, "")).filter(Boolean)

const LOOK_AGAIN = 10 * 60_000
const MOST_TOPICS = 10, NO_TOPIC = "No topic yet", OTHER = "Other topics"
const capital = (s: string) => s.replace(/^\p{Ll}/u, c => c.toUpperCase())

/** Notes with search. The index lives in memory and is checked against the files before each use, so other programs can change them. */
export class Brain {
  readonly store: NoteStore
  readonly #db = new DatabaseSync(":memory:")
  readonly #seen = new Map<string, Seen>()
  readonly #run = randomUUID().slice(0, 8)
  #changes = 0
  #still = false
  #graph: Graph | undefined
  readonly #sole: boolean
  #looked = -Infinity

  /** `sole` says that no other program changes these notes, so that the whole folder is not looked at each time. That is slow on a cloud's shared disk. */
  constructor(folder: string, sole = false) {
    this.store = new NoteStore(folder, sole)
    this.#sole = sole
    this.#db.exec(`create virtual table notes using fts5(id unindexed, title, tags, body, mtime unindexed, tokenize = "unicode61 remove_diacritics 2")`)
  }

  search(query: string, limit = 20): Hit[] {
    this.#refresh()
    const words = query.normalize("NFC").match(/[\p{L}\p{N}\p{M}]+/gu) ?? []
    // The index knows whole words. Words with symbols, such as C++, and languages without spaces need the plain search.
    const exact = UNSPACED.test(query) ? this.#contains(parts(query), limit)
      : /[^\p{L}\p{N}\p{M}\s?!.,;:'"’]/u.test(query) ? this.#contains([query.trim()], limit) : []
    if (exact.length || !words.length) return exact
    const terms = words.map(w => `"${w}"*`)
    for (const ask of [terms.join(" AND "), terms.join(" OR ")]) {
      const hits = this.#rows(`select id, title, tags, mtime, snippet(notes, 3, char(1), char(2), '…', 24) as snippet
        from notes where notes match ? order by bm25(notes, 0, 8, 4, 1) limit ?`, ask, limit)
      if (hits.length) return hits
    }
    return this.#contains([query.trim()], limit)
  }

  recent(limit = 50): Hit[] {
    this.#refresh()
    return this.#rows("select id, title, tags, mtime, substr(body, 1, 160) || iif(length(body) > 160, '…', '') as snippet from notes order by mtime desc, id limit ?", limit)
  }

  /** Look up the note that a [[link]] means: by path, title or file name. Made once for all the links on a page. */
  links(): (name: string) => string | undefined {
    this.#refresh()
    const all = this.#db.prepare("select id, title from notes order by length(id) desc, id desc").all() as { id: string; title: string }[]
    const by = (key: (n: { id: string; title: string }) => string) => all.map(n => [key(n).toLowerCase(), n.id] as const)
    // The last one with a name wins: a path before a title, a title before a file name, and the shortest path.
    const found = new Map([...by(n => basename(n.id, ".md")), ...by(n => n.title), ...by(n => n.id.slice(0, -3))])
    return name => found.get(name.trim().toLowerCase())
  }

  /** Changes whenever a note does. */
  key(): string {
    this.#refresh()
    return `${this.#run}-${this.#changes}`
  }

  graph(): Graph {
    const key = this.key()
    if (this.#graph?.key === key) return this.#graph
    const find = this.links(), all = [...this.#seen].sort((a, b) => a[0] < b[0] ? -1 : 1), place = new Map(all.map(([id], i) => [id, i]))
    const pairs = new Map<string, [number, number]>(), wanted = new Map<string, { title: string; from: Set<number> }>()
    all.forEach(([, note], i) => {
      for (const { name, path, whole } of note.links) {
        const id = (whole && find(whole)) || find(name), to = id === undefined ? undefined : place.get(id)
        if (to !== undefined && to !== i) pairs.set([i, to].sort((a, b) => a - b).join(), i < to ? [i, to] : [to, i])
        // A picture or another file is not a note that is waiting to be written.
        else if (to === undefined && name && !path && !/\.\w{1,5}$/.test(name)) {
          const w = wanted.get(name.toLowerCase()) ?? { title: name, from: new Set() }
          wanted.set(name.toLowerCase(), w)
          w.from.add(i)
        }
      }
    })
    const links = [...pairs.values()], near = all.map(() => [] as number[])
    for (const [a, b] of links) { near[a].push(b); near[b].push(a) }

    // The topic is the folder a note is in, or else its first tag, or else that of most of the notes it is linked with.
    const said = all.map(([id, n]) => id.includes("/") ? id.split("/")[0] : n.tags[0] ?? "")
    const own = said.map((s, i) => s || most(near[i].map(n => said[n]).filter(Boolean)) || "")
    const names = new Map<string, { name: string; count: number }>()
    for (const o of own) {
      const t = names.get(o.toLowerCase()) ?? { name: o ? capital(o) : NO_TOPIC, count: 0 }
      names.set(o.toLowerCase(), t)
      t.count++
    }
    const ranked = [...names].sort((a, b) => Number(!a[0]) - Number(!b[0]) || b[1].count - a[1].count || (a[1].name < b[1].name ? -1 : 1))
    const kept = ranked.length > MOST_TOPICS ? ranked.slice(0, MOST_TOPICS - 1) : ranked, topicAt = new Map(kept.map(([k], i) => [k, i]))
    const topics: Graph["topics"] = kept.map(([k, t]) => k ? t : { ...t, group: "none" })
    if (kept.length < ranked.length) topics.push({ name: OTHER, group: "other", count: ranked.slice(kept.length).reduce((n, [, t]) => n + t.count, 0) })

    const tags = new Map<string, { name: string; dots: number[] }>()
    all.forEach(([, note], i) => {
      for (const t of new Set(note.tags.map(t => t.toLowerCase()))) {
        if (topicAt.has(t)) continue
        const tag = tags.get(t) ?? { name: note.tags.find(n => n.toLowerCase() === t)!, dots: [] }
        tags.set(t, tag)
        tag.dots.push(i)
      }
    })
    const often = <T extends { size: number; name: string }>(a: T, b: T) => b.size - a.size || (a.name < b.name ? -1 : 1)
    return this.#graph = {
      key, links, topics,
      dots: all.map(([id, n], i) => ({ id, title: n.title, topic: topicAt.get(own[i].toLowerCase()) ?? topics.length - 1, near: near[i], updated: n.updated })),
      tags: [...tags.values()].map(t => ({ ...t, size: t.dots.length })).sort(often).slice(0, 14).map(({ name, dots }) => ({ name, dots })),
      wanted: [...wanted.values()].map(w => ({ ...w, name: w.title, size: w.from.size })).sort(often).slice(0, 60).map(w => ({ title: w.title, from: [...w.from] })),
    }
  }

  /** The places in the graph of the notes with a tag. */
  tagged(tag: string): number[] {
    return this.graph().dots.flatMap((d, i) => this.#seen.get(d.id)?.tags.some(t => t.toLowerCase() === tag.trim().toLowerCase()) ? [i] : [])
  }

  /** Notes that hold every one of the words, anywhere, even inside another word. */
  #contains(words: string[], limit: number): Hit[] {
    if (!words[0]) return []
    return this.#rows(`select id, title, tags, mtime, case when at > 0 then
        (case when at > 60 then '…' else '' end) || substr(body, max(1, at - 60), min(at - 1, 60)) || char(1) || substr(body, at, length(:w0)) || char(2) || substr(body, at + length(:w0), 100)
        else substr(body, 1, 160) end as snippet
      from (select *, instr(lower(body), lower(:w0)) as at from notes)
      where ${words.map((_, i) => `instr(lower(title || char(10) || tags || char(10) || body), lower(:w${i})) > 0`).join(" and ")}
      order by instr(lower(title), lower(:w0)) = 0, mtime desc limit :most`, { most: limit, ...Object.fromEntries(words.map((w, i) => [`w${i}`, w])) })
  }

  #rows(sql: string, ...values: SQLInputValue[] | [Record<string, SQLInputValue>]): Hit[] {
    return (this.#db.prepare(sql).all(...values as SQLInputValue[]) as Row[]).map(r =>
      ({ id: r.id, title: r.title, snippet: r.snippet, tags: r.tags ? r.tags.split("\n") : [], updated: new Date(r.mtime) }))
  }

  /** Do some reading that looks at the folder only once. Nothing may be written in it. */
  steady<T>(work: () => T): T {
    this.#refresh()
    this.#still = true
    try { return work() } finally { this.#still = false }
  }

  #refresh(): void {
    if (this.#still) return
    const { touched } = this.store
    // Look at everything now and then, and when a name might be another spelling of one that is known.
    const all = !this.#sole || performance.now() - this.#looked > LOOK_AGAIN || [...touched].some(([id, sure]) => !sure && !this.#seen.has(id))
    if (!all && !touched.size) return
    const listed = all ? this.store.list() : [...touched.keys()].flatMap(id => this.store.look(id) ?? [])
    const drop = this.#db.prepare("delete from notes where rowid = ?"), gone = new Set(all ? this.#seen.keys() : touched.keys())
    touched.clear()
    if (all) this.#looked = performance.now()
    this.#db.exec("begin")
    try {
      for (const { id, mtimeMs, changed, stamp } of listed) {
        gone.delete(id)
        if (this.#seen.get(id)?.stamp === stamp) continue
        let note
        try {
          note = this.store.read(id)
        } catch (e) {
          // One file that cannot be read must not hide the others.
          if (!(e instanceof NoteError)) tell(id, e)
          gone.add(id)
          continue
        }
        // A file changed a moment ago could change again with the same time on it, so look at it again next time.
        const old = this.#seen.get(id), now = Date.now() - changed > 3000 ? stamp : ""
        if (old?.version === note.version && old.updated.getTime() === note.updated.getTime()) {
          old.stamp = now
          continue
        }
        if (old) drop.run(old.row)
        const { lastInsertRowid: row } = this.#db.prepare("insert into notes (id, title, tags, body, mtime) values (?, ?, ?, ?, ?)").run(id, note.title, note.tags.join("\n"), note.text, mtimeMs)
        this.#seen.set(id, { row, stamp: now, version: note.version, title: note.title, tags: note.tags, updated: note.updated, links: linksIn(id, note.text) })
        this.#changes++
      }
      for (const id of gone) {
        const old = this.#seen.get(id)
        if (!old) continue
        drop.run(old.row)
        this.#seen.delete(id)
        this.#changes++
      }
    } finally {
      this.#db.exec("commit")
    }
  }
}

function most(names: string[]): string | undefined {
  const counts = new Map<string, number>()
  for (const n of names) counts.set(n, (counts.get(n) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0]
}
