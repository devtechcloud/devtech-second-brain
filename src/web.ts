import type { Skill } from "./skills.ts"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { type IncomingMessage, type ServerResponse, createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js"
import type { Brain } from "./brain.ts"
import { type Door, hasKey, isOwner, proofOf } from "./door.ts"
import { mcpServer } from "./mcp.ts"
import { type Note, NoteError } from "./notes.ts"
import { type Brought, type Show, bringPanel, broughtPanel, deletedPanel, dotList, earlierPanel, editPanel, gonePanel, hitList, looseDots, newPanel, noteAt, mapKey, notePanel, page, problemPanel, recentDots, refreshPanel, skillList, skillPanel, wantedList, welcome, shutPage, strangerPanel } from "./pages.ts"
import { zip } from "./zip.ts"

const file = (name: string, type: string) => ({ body: readFileSync(new URL(name, import.meta.url), "utf8"), type: `${type}; charset=utf-8` })
const FILES: Record<string, Reply> = { "/style.css": file("./style.css", "text/css"), "/app.js": file("./app.js", "text/javascript") }
/** Changes when the page does, so that a tab left open never mixes an old page with a new one. */
const BUILD = createHash("sha256").update(["style.css", "app.js", "pages.ts", "map.ts", "icons.ts", "markdown.ts"].map(f => readFileSync(new URL(f, import.meta.url), "utf8")).join()).digest("hex").slice(0, 12)
/** The notes say how big one can be. Sent by a form, a letter of it can take six bytes. */
const BIGGEST = 30_100_000, MOST_BROUGHT = 25_000_000
const HEADERS = {
  "content-security-policy": "default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; img-src data:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  "x-content-type-options": "nosniff",
  // Not no-referrer: a browser would then send its forms with an Origin of "null".
  "referrer-policy": "same-origin",
  "cross-origin-resource-policy": "same-origin",
  "cache-control": "no-store",
  "x-build": BUILD,
}

/** `bare` is a panel on its own, without the map and the topics. */
type Reply = { status?: number; body?: string | Buffer; type?: string; name?: string; to?: string; show?: Show; bare?: boolean }
class TooBig extends Error {}

async function sentIn(req: IncomingMessage, most: number): Promise<Buffer> {
  const parts: Buffer[] = []
  let size = 0
  for await (const part of req) {
    size += part.length
    if (size <= most) parts.push(part)
  }
  if (size > most) throw new TooBig()
  return Buffer.concat(parts)
}

const form = async (req: IncomingMessage) => new URLSearchParams((await sentIn(req, BIGGEST)).toString("utf8"))

/** Take in the notes somebody chose, from a folder or one by one. Nothing here is ever replaced. */
async function bring(brain: Brain, req: IncomingMessage): Promise<Reply> {
  let sent: FormData
  try {
    const type = String(req.headers["content-type"])
    sent = await new Response(new Uint8Array(await sentIn(req, MOST_BROUGHT)), { headers: { "content-type": type } }).formData()
  } catch (e) {
    if (e instanceof TooBig) return { status: 413, show: { title: "Bring notes in", panel: bringPanel("That is more than 25 MB, so nothing was brought in. Try one folder inside it at a time.") } }
    return { status: 400, show: { title: "Bring notes in", panel: bringPanel("That did not arrive whole, so nothing was brought in. Try again.") } }
  }
  if (sent.get("folder") !== folderId(brain)) return problem(409, "Another folder of notes has been opened since. Nothing has been changed.")
  const done: Brought = { came: 0, same: 0, taken: [], big: [], odd: [], left: Math.min(Math.max(Math.trunc(Number(sent.get("left"))) || 0, 0), 1e6) }
  let dates: Record<string, unknown> = {}
  try { dates = Object(JSON.parse(String(sent.get("dates") || "{}"))) } catch { /* the dates are a nicety */ }
  for (const from of ["whole", "some"]) for (const file of sent.getAll(from)) {
    if (typeof file === "string" || !file.name) continue
    // A folder is sent with its own name first. The notes go in this folder, not in one inside it.
    const id = from === "whole" ? file.name.replace(/^[^/]*\//, "") : file.name
    if (!/\.md$/i.test(id) || id.split("/").some(p => p.startsWith(".") || p === "node_modules")) { done.left++; continue }
    const when = Object.hasOwn(dates, file.name) ? dates[file.name] : 0
    try {
      const how = brain.store.bring(id.replace(/\.md$/i, ".md"), Buffer.from(await file.arrayBuffer()), new Date(typeof when === "number" && when > 0 ? when : 0))
      if (how === "new") done.came++
      else if (how === "same") done.same++
      else done.taken.push(id)
    } catch (e) {
      if (!(e instanceof NoteError)) throw e
      done[e.code === "big" ? "big" : "odd"].push(id)
    }
  }
  if (!done.came && !done.same && !done.taken.length && !done.big.length && !done.odd.length) return { status: 400, show: { title: "Bring notes in", panel: bringPanel(done.left ? "There were no notes in that. A note is a file that ends in .md." : "There was nothing to bring in. Choose a folder or some files.") } }
  return { show: { title: "Notes brought in", panel: broughtPanel(done) } }
}

/** The way in for an AI tool that is somewhere else. Each request stands by itself. */
async function answerTool(brain: Brain, added: (note: Note) => void, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const server = mcpServer(brain, added), transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
  res.on("close", () => { void transport.close(); void server.close() })
  await server.connect(transport)
  await transport.handleRequest(req, res)
}

const problem = (status: number, message: string, id?: string): Reply => ({ status, show: { title: "Second brain", panel: problemPanel(message, id) } })

const folderId = (brain: Brain) => createHash("sha256").update(brain.store.folder).digest("hex").slice(0, 16)

function home(brain: Brain, v: (name: string) => string, skills: Skill[]): Show {
  const g = brain.graph(), query = v("q").trim().slice(0, 500), same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
  if (query) {
    const place = new Map(g.dots.map((d, i) => [d.id, i])), hits = brain.search(query, 200).filter(h => place.has(h.id)), lit = hits.map(h => place.get(h.id)!)
    return { title: `${query}, search`, query, lit, panel: hitList(g, hits, lit, query) }
  }
  if (v("topic")) {
    const at = g.topics.findIndex(t => !t.group && same(t.name, v("topic"))), lit = g.dots.flatMap((d, i) => d.topic === at ? [i] : []), name = g.topics[at]?.name ?? v("topic")
    return { title: name, sel: `topic ${name}`, lit, list: true, panel: dotList(g, name, lit, "There are no notes on this topic.") }
  }
  if (v("tag")) {
    const lit = brain.tagged(v("tag"))
    return { title: `#${v("tag")}`, sel: `tag ${v("tag")}`, lit, list: true, panel: dotList(g, `#${v("tag")}`, lit, "No note has this tag.") }
  }
  const group = g.topics.findIndex(t => t.group && t.group === v("show"))
  if (group >= 0) {
    const { name } = g.topics[group], lit = g.dots.flatMap((d, i) => d.topic === group ? [i] : [])
    return { title: name, sel: v("show"), lit, list: true, panel: dotList(g, name, lit, "") }
  }
  switch (v("show")) {
    case "skills": return { title: "Skills", sel: "skills", lit: [], skill: "", panel: skillList(skills) }
    case "recent": return { title: "Changed this week", sel: "recent", lit: recentDots(g), list: true, panel: dotList(g, "Changed this week", recentDots(g), "Nothing has changed in the last seven days.") }
    case "loose": return { title: "Not linked yet", sel: "loose", lit: looseDots(g), list: true, panel: dotList(g, "Not linked yet", looseDots(g), "Every note is linked with another.") }
    case "wanted": return { title: "Waiting to be written", sel: "wanted", lit: [...new Set(g.wanted.flatMap(w => w.from))], panel: wantedList(g) }
  }
  return { title: "Second brain", sel: "all", list: g.links.length >= 3, panel: welcome(g) }
}

const at = (brain: Brain, id: string) => { const i = brain.graph().dots.findIndex(d => d.id === id); return i < 0 ? undefined : i }

function get(brain: Brain, path: string, values: URLSearchParams, skills: Skill[]): Reply | undefined {
  const { store } = brain, v = (name: string) => values.get(name) ?? ""
  switch (path) {
    case "/": return { show: home(brain, v, skills) }
    case "/note": {
      let note
      try { note = store.read(v("id")) } catch (e) {
        const last = e instanceof NoteError && e.code === "missing" ? store.history(v("id"))[0] : undefined
        if (!last) throw e
        return { status: 404, show: { title: "Deleted note", panel: gonePanel(v("id"), last) } }
      }
      const focus = at(brain, note.id)
      return { show: { title: note.title, focus, panel: notePanel(brain.graph(), focus, note, store.history(note.id), brain.links()) } }
    }
    case "/skill": {
      const skill = skills.find(k => k.name === v("name"))
      return skill && { show: { title: skill.name, sel: "skills", lit: [], skill: skill.name, panel: skillPanel(skill) } }
    }
    case "/new": return { show: { title: "New note", wide: true, panel: newPanel({ title: v("title") }) } }
    case "/edit": {
      const note = store.read(v("id"))
      return { show: { title: `Edit ${note.title}`, wide: true, focus: at(brain, note.id), panel: editPanel(note) } }
    }
    case "/earlier": {
      const old = store.earlier(v("id"), v("at"))
      let now = ""
      try { now = store.read(v("id")).version } catch (e) { if (!(e instanceof NoteError && e.code === "missing")) throw e }
      return { show: { title: `${old.title}, earlier`, focus: at(brain, old.id), panel: earlierPanel(old, v("at"), now) } }
    }
    case "/deleted": return { show: { title: "Deleted notes", sel: "deleted", panel: deletedPanel(store.deleted().map(id => ({ id, at: store.history(id)[0] }))) } }
    case "/bring": return { show: { title: "Bring notes in", sel: "bring", panel: bringPanel() } }
    case "/copy": return { type: "application/zip", name: `second-brain-${new Date().toISOString().slice(0, 10)}.zip`, body: zip(store.everything().map(({ id, ...file }) => ({ name: id, ...file }))) }
    case "/key": return { body: mapKey(brain.graph(), skills), type: "text/plain; charset=utf-8" }
  }
}

function post(brain: Brain, path: string, values: URLSearchParams): Reply | undefined {
  const { store } = brain, v = (name: string) => values.get(name) ?? ""
  // A form that does not say which folder it is for comes from a page older than this check.
  if (v("folder") !== folderId(brain)) {
    if (path !== "/new" && path !== "/edit") return problem(409, "Another folder of notes has been opened since. Nothing has been changed.")
    const typed = { title: v("title"), text: v("text"), tags: v("tags") }
    return { status: 409, show: { title: "New note", wide: true, panel: newPanel(typed, "Another folder of notes has been opened since you started writing. Nothing has been saved. Save to put this in the folder that is open now, as a new note.") } }
  }
  switch (path) {
    case "/new": {
      const typed = { title: v("title"), text: v("text"), tags: v("tags") }
      if (!typed.title.trim()) return { status: 400, show: { title: "New note", wide: true, panel: newPanel(typed, "Give the note a title.") } }
      return { to: noteAt(store.add({ ...typed, tags: typed.tags.split(",") }).id) }
    }
    case "/edit":
      try {
        return { to: noteAt(store.update(v("id"), v("text"), v("version")).id) }
      } catch (e) {
        if (e instanceof NoteError && e.code === "changed") {
          const note = store.read(v("id"))
          return { status: 409, show: { title: `Edit ${note.title}`, wide: true, focus: at(brain, note.id), panel: editPanel(note, v("text")) } }
        }
        if (e instanceof NoteError && e.code === "missing")
          return { status: 409, show: { title: "New note", wide: true, panel: newPanel({ title: v("title") || v("id").replace(/^.*\/|\.md$/g, ""), text: v("text"), tags: v("tags") }, "This note was deleted while you were writing. Save to keep your text as a new note.") } }
        throw e
      }
    case "/delete":
      try { store.remove(v("id"), v("version")) } catch (e) {
        if (e instanceof NoteError && e.code === "changed") return problem(409, "This note has changed since you opened it, so it has not been deleted.", v("id"))
        throw e
      }
      return { to: "/" }
    case "/restore": return { to: noteAt(store.restore(v("id"), v("at"), v("version")).id) }
  }
}

/** Serve the notes, to this computer only unless there is a `door`, which says who may come in from the internet. */
export function startWeb(brain: Brain, port: number, { folder = brain.store.folder, skills = () => [], door }: { folder?: string; skills?: () => Skill[]; door?: Door } = {}): Promise<{ url: string; close: () => Promise<void> }> {
  // Counting the deleted notes means looking through the history, so do it only when something has changed.
  let gone = { key: "", count: 0 }
  const deleted = () => {
    if (gone.key !== brain.key()) gone = { key: brain.key(), count: brain.store.deleted().length }
    return gone.count
  }
  /** The page itself, made from the same look at the folder as what is on it. */
  const drawn = ({ show, bare, ...rest }: Reply, req: IncomingMessage, allowed: boolean): Reply => {
    const known = req.headers["x-map"]
    if (!show) return rest
    // Somebody who may not be here gets the words and nothing about the notes.
    if (!allowed || rest.status === 403) return { ...rest, body: shutPage(show.panel) }
    if (bare) return { ...rest, status: 409, body: `<main id="panel" data-title="${show.title}">${show.panel}</main>` }
    return { ...rest, body: page({ graph: brain.graph(), folder, deleted: deleted(), skills: skills(), id: folderId(brain), build: BUILD, cloud: !!door }, show, known === undefined ? undefined : String(known)) }
  }
  /** The notes that `cloud check` made since this started. An AI tool may take back these, as they were written, and no others. */
  const tests = new Map<string, string>()
  // Once somebody has come by the safe address, their browser never tries the other one.
  const headers = door ? { ...HEADERS, "strict-transport-security": "max-age=31536000" } : HEADERS
  const server = createServer(async (req, res) => {
    let reply: Reply | undefined, sent: URLSearchParams | undefined
    /** Nothing about the notes is drawn until this is true, whatever goes wrong on the way. */
    let allowed = false
    try {
      // A website can point its own name at 127.0.0.1, so the name asked for has to be ours.
      const host = req.headers.host ?? "", here = (server.address() as AddressInfo).port
      const url = URL.parse(req.url ?? "/", "http://localhost")
      // Azure decides by the address as it was sent whether to ask for a sign-in. One that reads as /mcp there and as another page here must not get by.
      const other = door && url && (req.url!.split("?")[0] !== url.pathname || /^\/mcp/i.test(url.pathname) && url.pathname !== "/mcp")
      if (!url || other || !(door ? [door.host] : [`127.0.0.1:${here}`, `localhost:${here}`]).includes(host)) reply = problem(403, "This address is not allowed.")
      else if (door && url.pathname === "/mcp") {
        // Azure lets anybody get as far as this one address, so the key is all that stands here.
        if (req.headers.origin !== undefined) reply = problem(403, "That did not come from an AI tool.")
        else if (req.method === "POST" && /^[\w-]{43}$/.test(url.searchParams.get("prove") ?? "")) reply = { body: proofOf(door.key, url.searchParams.get("prove")!), type: "text/plain" }
        else if (!hasKey(door, req.headers)) reply = problem(401, "The key is missing or wrong.")
        else if (req.method !== "POST") reply = problem(405, "That is not something an AI tool does here.")
        else if (url.searchParams.has("tested")) {
          const id = url.searchParams.get("tested")!, version = tests.get(id)
          // One that somebody has changed, or put back, is theirs.
          if (!version || brain.store.history(id).length) reply = problem(403, "That is not a note made to test with.")
          else { brain.store.discard(id, version); tests.delete(id); reply = { status: 200, body: "", type: "text/plain" } }
        } else {
          for (const [name, value] of Object.entries(headers)) res.setHeader(name, value)
          return await answerTool(brain, note => {
            const word = /^Setup (check\w{6,20})$/.exec(note.title)?.[1]
            if (word && note.text === `A note to test with: ${word}.`) tests.set(note.id, note.version)
          }, req, res)
        }
      }
      else if (door && !isOwner(door, req.headers)) reply = url.pathname === "/style.css" && req.method === "GET" ? FILES[url.pathname] : { status: 403, show: { title: "Second brain", panel: strangerPanel() } }
      else if (allowed = true, req.method === "GET" || req.method === "HEAD") reply = FILES[url.pathname] ?? brain.steady(() => {
        const known = req.headers["x-map"] !== undefined
        // A tab from before an update. Its script loads the page again, and an older script shows this.
        const found = known && url.pathname !== "/key" && req.headers["x-build"] !== BUILD ? { show: { title: "Second brain", panel: refreshPanel() }, bare: true } : get(brain, url.pathname, url.searchParams, skills())
        return found?.show ? drawn(found, req, allowed) : found
      })
      else if (req.method !== "POST") reply = problem(405, "That is not something this page does.")
      else if (req.headers.origin !== `${door ? "https" : "http"}://${host}`) reply = problem(403, "That did not come from this page.")
      else if (url.pathname === "/bring") reply = await bring(brain, req)
      else reply = post(brain, url.pathname, sent = await form(req))
      reply ??= problem(404, "There is no such page.")
    } catch (e) {
      if (e instanceof TooBig) reply = problem(413, "That note is too big. The most is 5 MB.")
      else if (e instanceof NoteError) reply = problem(({ changed: 409, big: 413, invalid: 400 } as Record<string, number>)[e.code] ?? 404, e.message, e.code === "changed" ? sent?.get("id") ?? undefined : undefined)
      else {
        console.error(e)
        reply = problem(500, door ? "Something went wrong. The log in Azure says more." : "Something went wrong. The window running the brain says more.")
      }
    }
    if (res.headersSent) return void res.end()
    if (req.method === "POST") req.resume()
    if (reply.show) {
      const unfinished = reply
      try {
        // Somebody who may not be here, or a form from another website, must not be able to make the brain go through its notes.
        reply = allowed && unfinished.status !== 403 ? brain.steady(() => drawn(unfinished, req, allowed)) : drawn(unfinished, req, allowed)
      } catch (e) {
        console.error(e)
        reply = { status: 500, body: unfinished.show!.panel }
      }
    }
    res.writeHead(reply.to ? 303 : reply.status ?? 200, { ...headers, "content-type": reply.type ?? "text/html; charset=utf-8", ...reply.name ? { "content-disposition": `attachment; filename="${reply.name}"` } : {}, ...reply.status === 401 ? { "www-authenticate": "Bearer" } : {}, ...reply.to ? { location: reply.to } : {} })
    res.end(req.method === "HEAD" ? undefined : reply.body)
  })
  return new Promise((done, fail) => {
    server.once("error", fail)
    server.listen(port, door ? "0.0.0.0" : "127.0.0.1", () => done({
      url: door ? `https://${door.host}/` : `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
      close: () => new Promise(closed => { server.close(() => closed()); server.closeAllConnections() }),
    }))
  })
}
