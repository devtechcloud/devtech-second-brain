import { createHash } from "node:crypto"
import type { Graph, Hit } from "./brain.ts"
import { type Icon, icon, iconFor } from "./icons.ts"
import { RINGS, type Sector, type Spot, layout } from "./map.ts"
import { render } from "./markdown.ts"
import type { Skill } from "./skills.ts"
import { type Note, headingIn, timeOf } from "./notes.ts"

const SAFE: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }
export const esc = (s: string) => s.replace(/[&<>"']/g, c => SAFE[c])
const to = (path: string, values: Record<string, string>) => `${path}?${Object.entries(values).map(([k, v]) => `${k}=${encodeURIComponent(v.toWellFormed())}`).join("&")}`
export const noteAt = (id: string) => to("/note", { id })
const when = (d: Date) => `<time datetime="${d.toISOString()}">${esc(d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }))}</time>`
const chips = (tags: string[]) => tags.length ? `<ul class="tags">${tags.map(t => `<li><a href="${to("/", { tag: t })}">${esc(t)}</a></li>`).join("")}</ul>` : ""

/** The part of a preview near the first word that matched. A long run of spaces or of one letter is all one word to the search. */
function around(snippet: string): string {
  const at = Math.max(0, snippet.indexOf("\u0001") - 200), text = snippet.slice(at, at + 2000).replace(/[^\S\n]+/g, " ").replace(/\n\s*/g, "\n").slice(0, 600).toWellFormed()
  return text.lastIndexOf("\u0001") > text.lastIndexOf("\u0002") ? text + "\u0002" : text
}
/** A preview without the Markdown marks. The words that matched are between \u0001 and \u0002. */
const marked = (snippet: string) => esc(around(snippet)
  .replace(/^\s*(?:[|:\- ]*-{3}[|:\- ]*|```.*)$/gm, "").replace(/^\s*(?:#{1,6}|>|[-*+])\s+/gm, "").replace(/\*\*|__|`|\[\[|\]\]/g, "")
  .replace(/\[([^\]\n]*)\]\([^)\n]*\)/g, "$1").replace(/\s*\|\s*/g, "  ")).replaceAll("\u0001", "<mark>").replaceAll("\u0002", "</mark>")

// ---- The map

/** The map is drawn on a circle this many units across, whatever its size on the screen. */
const R = 500
const n1 = (n: number) => String(Math.round(n * 10) / 10)
const xy = ({ angle, radius }: Spot) => [Math.sin(angle) * radius * R, -Math.cos(angle) * radius * R] as const
const hue = (topic: number) => `h${topic % 10}`

/** About how wide some letters are. Japanese and emoji are nearly twice as wide as Latin ones. */
const wide = (s: string, px: number) => [...s].reduce((sum, c) => sum + (c > "\u2e7f" ? 1.1 : 0.56), 0) * px

/** The letters that fit, with dots if some had to go. */
function fit(name: string, px: number, room: number): string {
  if (wide(name, px) <= room) return name
  // No letter is narrower than half its height, so most of a very long name need not be measured.
  const letters = [...name].slice(0, Math.ceil(room / px * 2) + 4)
  while (letters.length > 3 && wide(letters.join(""), px) + px * 0.6 > room) letters.pop()
  return letters.join("").trimEnd() + "…"
}

/** A name written along a ring, turned over in the bottom half so that it is never upside down. */
function curved(id: string, name: string, middle: number, room: number, ring: number, size: number, kind: string): string {
  const radius = ring * R
  const px = Math.max(Math.min(size, size * room * radius / wide(name, size)), 12)
  const shown = fit(name, px, room * radius)
  const half = Math.min(Math.max(room / 2, wide(shown, 32) / radius / 2) + 0.05, Math.PI * 0.98), below = Math.cos(middle) < -1e-9
  const [x1, y1] = xy({ angle: middle - half, radius: ring }), [x2, y2] = xy({ angle: middle + half, radius: ring }), big = half * 2 > Math.PI ? 1 : 0
  const arc = below ? `M${n1(x2)} ${n1(y2)}A${radius} ${radius} 0 ${big} 0 ${n1(x1)} ${n1(y1)}` : `M${n1(x1)} ${n1(y1)}A${radius} ${radius} 0 ${big} 1 ${n1(x2)} ${n1(y2)}`
  // The smaller the map, the larger its letters are drawn. A name that would then run into the next one stays small, or is left to the list.
  const tight = (wide(shown, 24) > room * radius ? " snug" : "") + (wide(shown, 32) > room * radius ? " tight" : "")
  return `<path id="${id}" d="${arc}" fill="none"/><text class="${kind}${tight}" font-size="${n1(px)}" dy=".35em"><textPath href="#${id}" startOffset="50%" text-anchor="middle">${esc(shown)}</textPath></text>`
}

/** The notes that changed this week, newest first, and no more than fit on their ring. */
function clocksOf(g: Graph): number[] {
  const taken = new Map<number, number>()
  return recentDots(g).sort((a, b) => g.dots[b].updated.getTime() - g.dots[a].updated.getTime()).filter(i => {
    const topic = g.dots[i].topic, n = (taken.get(topic) ?? 0) + 1
    taken.set(topic, n)
    return n <= 2
  }).slice(0, 14)
}

/** Changes with everything the map shows: the notes, the skills, and which notes are new this week. */
export const mapKey = (g: Graph, skills: Skill[]) => `${g.key}-${createHash("sha256").update(JSON.stringify([new Date().toDateString(), skills.map(k => k.name), clocksOf(g)])).digest("hex").slice(0, 8)}`
/** Where a topic's notes are listed. */
const topicAt = (t: Graph["topics"][number]) => to("/", t.group ? { show: t.group } : { topic: t.name })

function map(graph: Graph, skills: Skill[]): string {
  const { dots, links, topics, tags, wanted } = graph, clocks = clocksOf(graph), place = layout(graph, skills.length, clocks.map(i => dots[i].topic)), out = place.edge * R
  // Fainter as they add up, so that a busy topic does not turn into a solid block.
  const faint = Math.min(Math.max(80 / Math.max(links.length, 1), 0.07), 0.4)
  const base = Math.min(place.spacing * R * 0.21, dots.length <= 12 ? 14 : dots.length < 60 ? 9 : 5.4), size = (i: number) => base * (0.72 + Math.min(dots[i].near.length, 14) / 14 * 0.95)
  // Links bend towards the centre, so that they gather instead of crossing the notes.
  const lines = links.map(([a, b]) => {
    const [ax, ay] = xy(place.dots[a]), [bx, by] = xy(place.dots[b])
    return `<path class="${hue(dots[a].topic)}" data-a="${a}" data-b="${b}" d="M${n1(ax)} ${n1(ay)}Q${n1((ax + bx) * 0.225)} ${n1((ay + by) * 0.225)} ${n1(bx)} ${n1(by)}"/>`
  })
  const circle = (i: number, grow = 1) => { const [x, y] = xy(place.dots[i]); return `cx="${n1(x)}" cy="${n1(y)}" r="${n1(size(i) * grow)}"` }
  // Names beside the notes while there is room: the most linked first, and none over another name or another note.
  const taken: number[][] = dots.map((_, i) => { const [x, y] = xy(place.dots[i]), r = size(i) * 1.2; return [x - r, y - r, x + r, y + r] })
  const names = dots.length > 28 ? "" : dots.map((_, i) => i).sort((a, b) => dots[b].near.length - dots[a].near.length).map(i => {
    const [x, y] = xy(place.dots[i]), short = fit(dots[i].title, 18, 200), half = wide(short, 18) / 2, top = y + size(i) + 3, box = [x - half, top, x + half, top + 20]
    const away = [box[0], box[2]].flatMap(x => [box[1], box[3]].map(y => Math.hypot(x, y))), middle = Math.hypot(Math.max(Math.abs(x) - half, 0), Math.max(Math.abs(top + 10) - 10, 0))
    if (Math.max(...away) > 0.645 * R || skills.length && middle < 0.26 * R) return ""
    if (taken.some((t, j) => j !== i && box[0] < t[2] && box[2] > t[0] && box[1] < t[3] && box[3] > t[1])) return ""
    taken.push(box)
    return `<text class="name" data-n="${i}" x="${n1(x)}" y="${n1(top + 14)}">${esc(short)}</text>`
  }).join("")
  const room = (s: Sector) => s.end - s.start, sparse = skills.length > dots.length * 2, small = sparse ? 2.6 : skills.length > 110 ? 3 : 3.6
  const chip = (x: number, y: number, r: number, drawn: Icon, hit: number) => `<circle class="hit" cx="${n1(x)}" cy="${n1(y)}" r="${hit}"/><circle class="halo" cx="${n1(x)}" cy="${n1(y)}" r="${n1(r * 1.15)}"/><circle class="disc" cx="${n1(x)}" cy="${n1(y)}" r="${r}"/><g transform="translate(${n1(x)} ${n1(y)})"><g class="drawn">${icon(drawn, Math.round(r * 1.04))}</g></g>`
  return `<svg id="map"${sparse ? ' class="sparse"' : ""} data-key="${mapKey(graph, skills)}" data-near="${n1(((clocks.length || !tags.length ? RINGS.topics : 0.73) + 0.05) * R)}" viewBox="${n1(-out)} ${n1(-out)} ${n1(out * 2)} ${n1(out * 2)}" role="group" aria-label="A map of your ${dots.length} notes and how they link. The same notes are in the list after it.">
<defs><radialGradient id="ground"><stop offset="0" stop-color="#0b0d0d" stop-opacity=".96"/><stop offset=".5" stop-color="#0b0d0d" stop-opacity=".86"/><stop offset="1" stop-color="#0b0d0d" stop-opacity="0"/></radialGradient><filter id="blur" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="${n1(Math.max(base * 0.95, 2.3))}"/></filter><filter id="halo" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="5"/></filter></defs>
<circle class="ground" r="${n1(out)}" fill="url(#ground)"/>
${clocks.length ? `<circle class="ring" r="${RINGS.clocks * R}"/>` : ""}${tags.length ? `<circle class="ring" r="${RINGS.tags * R}"/>` : ""}
<g class="spread">
<g class="links" stroke-opacity="${faint.toFixed(2)}">${lines.join("")}</g>
</g>
<g class="skills" aria-hidden="true">${skills.map((k, i) => { const [x, y] = xy(place.skills[i]); return `<a href="${to("/skill", { name: k.name })}" data-s="${esc(k.name)}" tabindex="-1" aria-label="Skill: ${esc(k.name)}"><circle cx="${n1(x)}" cy="${n1(y)}" r="${small}"/></a>` }).join("")}</g>
<g class="wanted" aria-hidden="true">${wanted.map((w, i) => { const [x, y] = xy(place.wanted[i]); return `<a href="${to("/new", { title: w.title })}" data-w="${i}" data-from="${w.from.join(" ")}" tabindex="-1" aria-label="${esc(w.title)}, not written yet"><circle cx="${n1(x)}" cy="${n1(y)}" r="${skills.length ? 4.6 : 6}"/></a>` }).join("")}</g>
<g class="spread">
${dots.length <= 1500 ? `<g class="glow" filter="url(#blur)">${dots.map((d, i) => `<circle class="${hue(d.topic)}" data-n="${i}" ${circle(i, 1.2)}/>`).join("")}</g>` : ""}
<g class="dots" aria-hidden="true">${dots.map((d, i) => `<a href="${noteAt(d.id)}" data-n="${i}" tabindex="-1" aria-label="${esc(d.title)}"><circle class="${hue(d.topic)}" ${circle(i)}/></a>`).join("")}</g>
${names}
</g>
<g class="topics" aria-hidden="true">${topics.map((t, i) => { const s = place.sectors[i], from = dots.flatMap((d, n) => d.topic === i ? [n] : []); return `<a class="${hue(i)}" href="${topicAt(t)}" data-from="${from.join(" ")}" data-name="${esc(t.name)}" tabindex="-1" aria-label="${esc(t.name)}, ${from.length} ${from.length === 1 ? "note" : "notes"}">${curved(`t${i}`, t.name, (s.start + s.end) / 2, room(s), clocks.length || !tags.length ? RINGS.topics : 0.73, 18.5, "topic")}</a>` }).join("")}</g>
<g class="tagged">${tags.map((t, i) => { const [x, y] = xy(place.tags[i]); return `<a href="${to("/", { tag: t.name })}" data-t="${esc(t.name.toLowerCase())}" data-from="${t.dots.join(" ")}" aria-label="Tag: ${esc(t.name)}, ${t.dots.length} ${t.dots.length === 1 ? "note" : "notes"}">${chip(x, y, 25, iconFor(t.name), 57)}${curved(`g${i}`, t.name, place.tags[i].angle, 2 * Math.PI / tags.length * 0.92, RINGS.tagNames, 15.5, "tag")}</a>` }).join("")}</g>
<g class="clocks" aria-hidden="true">${clocks.map((d, i) => { const [x, y] = xy(place.clocks[i]); return `<a href="${noteAt(dots[d].id)}" data-n="${d}" tabindex="-1" aria-label="Changed ${esc(dots[d].updated.toLocaleDateString(undefined, { day: "numeric", month: "short" }))}: ${esc(dots[d].title)}">${chip(x, y, 15.5, "clock", 30)}</a>` }).join("")}</g>
<a class="centre" href="/" aria-label="All notes">${chip(0, 0, 42.5, "book-text", 57)}</a>
</svg>`
}

// ---- The page around it

/** What the page is showing: `lit` are the notes to light up, and `focus` is the one that is open. A `list` only names what the map shows, so on a wide screen it is tucked away. */
export type Show = { title: string; panel: string; sel?: string; query?: string; lit?: number[]; focus?: number; wide?: boolean; skill?: string; list?: boolean }
/** `folder` is empty for the example. */
export type Frame = { graph: Graph; folder: string; deleted: number; skills: Skill[]; id: string; build: string; cloud?: boolean }

const week = (d: Date) => daysAgo(d) < 7
export const recentDots = (g: Graph) => g.dots.flatMap((d, i) => week(d.updated) ? [i] : [])
export const looseDots = (g: Graph) => g.dots.flatMap((d, i) => d.near.length ? [] : [i])

const more = (cloud?: boolean) => `<a href="/bring">Bring notes in</a><a href="/copy" download>Take a copy</a>${cloud ? '<a href="/.auth/logout">Sign out</a>' : ""}`

function sidebar({ graph, folder, deleted, skills, cloud }: Frame, sel: string): string {
  const row = (key: string, href: string, name: string, count: number | "", mark: string | { icon: Icon }) =>
    `<li><a href="${esc(href)}"${key === sel ? ' aria-current="true"' : ""}>${typeof mark === "string" ? `<span class="mark ${mark}"></span>` : icon(mark.icon)}<span class="what">${esc(name)}</span><span class="count">${count}</span></a></li>`
  return `<nav id="side" aria-label="Topics">
<p class="brand"><a href="/">Second brain</a></p>
<a class="button" href="/new">${icon("plus")}New note</a>
<button type="button" id="more" popovertarget="rest" aria-label="More">${icon("ellipsis")}</button>
<ul class="kinds">${row("all", "/", "All notes", graph.dots.length, { icon: "waypoints" })}${graph.topics.length > 1 || !graph.topics[0]?.group ? graph.topics.map((t, i) => row(t.group ?? `topic ${t.name}`, topicAt(t), t.name, t.count, hue(i))).join("") : ""}</ul>
<div id="rest" popover>
<ul>${row("recent", "/?show=recent", "Changed this week", recentDots(graph).length, { icon: "history" })}${looseDots(graph).length ? row("loose", "/?show=loose", "Not linked yet", looseDots(graph).length, { icon: "circle-dashed" }) : ""}${graph.wanted.length ? row("wanted", "/?show=wanted", "Waiting to be written", graph.wanted.length, { icon: "pencil" }) : ""}${deleted ? row("deleted", "/deleted", "Deleted", deleted, { icon: "trash-2" }) : ""}${skills.length ? row("skills", "/?show=skills", "Skills", skills.length, { icon: "wand-sparkles" }) : ""}</ul>
<p class="where">${cloud ? "In your own Azure account" : folder ? `Files in <code>${esc(folder)}</code>` : "A made-up law firm. Nothing you do here is kept."}</p>
<p class="where more">${more(cloud)}</p>
</div>
</nav>`
}

/** `known` is the map the browser already has. When it is the current one, only the panels are sent. */
export function page(frame: Frame, show: Show, known?: string): string {
  const { graph } = frame
  const side = sidebar(frame, show.sel ?? ""), panel = `<main id="panel" data-title="${esc(show.title)}" data-key="${graph.key}"${show.focus === undefined ? "" : ` data-focus="${show.focus}"`}${show.lit ? ` data-lit="${show.lit.join(" ")}"` : ""}${show.wide ? " data-wide" : ""}${show.list ? " data-list" : ""}${show.skill === undefined ? "" : ` data-skill="${esc(show.skill)}"`}>
${show.panel.replace("<h1>", '<h1 tabindex="-1">')
    // Every form says which notes it was opened for, in case another folder has been opened at this address since.
    .replace(/<form [^>]*method="post"[^>]*>/g, form => `${form}<input type="hidden" name="folder" value="${frame.id}">`)}
</main>`
  const picture = known === mapKey(graph, frame.skills) ? "" : map(graph, frame.skills)
  if (known !== undefined) return side + panel + picture
  return `<!doctype html>
<html lang="en" data-build="${frame.build}"${frame.cloud ? " data-cloud" : ""}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<meta name="theme-color" content="#0b0d0d">
<title>${esc(show.title)}</title>
<link rel="stylesheet" href="/style.css?v=${frame.build}">
<link rel="icon" href="data:,">
<script src="/app.js?v=${frame.build}" defer></script>
</head>
<body>
<a class="skip" href="#panel">Skip to the notes</a>
${side}
<section id="stage" aria-label="Map">
${picture}
<div id="zoom" role="group" aria-label="Zoom the map" hidden><button type="button" data-zoom="in" aria-label="Zoom in">${icon("plus")}</button><button type="button" data-zoom="out" aria-label="Zoom out">${icon("minus")}</button><button type="button" data-zoom="all" aria-label="Show the whole map">${icon("maximize")}</button></div>
</section>
<form id="search" action="/" role="search"><span class="find"><input type="search" name="q" value="${esc(show.query ?? "")}" aria-label="Search your notes" placeholder="Search your notes" autocomplete="off"><kbd aria-hidden="true">/</kbd></span><button tabindex="-1">Search</button><button type="button" id="list" class="quiet" aria-expanded="false" aria-controls="panel">${icon("list")}List</button><a class="button add" href="/new" aria-label="New note">${icon("plus")}</a></form>
<p id="said" role="status"></p>
${panel}
</body>
</html>
`
}

// ---- What goes in the panel

const dotRow = (g: Graph, i: number, detail = "", last = "") => `<li><a href="${noteAt(g.dots[i].id)}" data-n="${i}"><span class="mark ${hue(g.dots[i].topic)}"></span><span class="what">${esc(g.dots[i].title)}${detail}</span>${last}</a></li>`
const day = (d: Date) => `<time datetime="${d.toISOString()}">${daysAgo(d) <= 0 ? "Today" : daysAgo(d) === 1 ? "Yesterday" : esc(d.toLocaleDateString(undefined, { day: "numeric", month: "short" }))}</time>`
const MOST = 200

const daysAgo = (d: Date, now = new Date()) => Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 86_400_000)
/** Under which heading a note goes: this week while it is new, and its month after that. */
const era = (d: Date) => week(d) ? "This week" : d.toLocaleDateString(undefined, { month: "long", ...d.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" } })

export function dotList(g: Graph, title: string, dots: number[], none: string): string {
  const sorted = [...dots].sort((a, b) => g.dots[b].updated.getTime() - g.dots[a].updated.getTime() || a - b).slice(0, MOST), eras = new Map<string, number[]>()
  for (const i of sorted) { const when = era(g.dots[i].updated); eras.set(when, [...eras.get(when) ?? [], i]) }
  return `<h1>${esc(title)}</h1>
<p class="about">${dots.length ? `${dots.length} ${dots.length === 1 ? "note" : "notes"}` : esc(none)}</p>
${[...eras].map(([when, some]) => `<h2 class="era">${esc(when)}</h2><ul class="notes">${some.map(i => dotRow(g, i, "", day(g.dots[i].updated))).join("")}</ul>`).join("\n")}
${dots.length > MOST ? `<p class="about">These are the newest ${MOST}. Search to find an older one.</p>` : ""}`
}

export function welcome(g: Graph): string {
  if (!g.dots.length) return `<h1>Your map starts here</h1><p>Each note becomes a point of light. Link two notes and a line joins them.</p><p><a class="button" href="/new">Write the first note</a></p>`
  const few = g.links.length < 3 ? `<p class="hint">Your map is just starting. Put <code>[[another note]]</code> in a note to join the two, and add a tag to give it a topic and a colour.</p>` : ""
  return few + dotList(g, "All notes", g.dots.map((_, i) => i), "")
}

export function hitList(g: Graph, hits: Hit[], places: number[], query: string): string {
  return `<h1>Notes about “${esc(query)}”</h1>
${hits.length ? `<p class="about">${hits.length}${hits.length === MOST ? " or more" : ""} ${hits.length === 1 ? "note" : "notes"}, best match first</p>
<ul class="notes">${hits.slice(0, MOST).map((h, i) => dotRow(g, places[i], `<span class="snippet">${marked(h.snippet)}</span>`)).join("")}</ul>`
    : `<p>Nothing found. Try fewer words, or <a href="${to("/new", { title: query })}">make a note called that</a>.</p>`}`
}

export function wantedList(g: Graph): string {
  return `<h1>Waiting to be written</h1><p class="about">Your notes link to these, and nobody has written them yet. They are the dashed points near the centre.</p>
<ul class="notes">${g.wanted.map((w, i) => `<li><a href="${to("/new", { title: w.title })}" data-w="${i}"><span class="mark towrite"></span><span class="what">${esc(w.title)}<small>Linked from ${esc(w.from.slice(0, 3).map(i => g.dots[i].title).join(", "))}${w.from.length > 3 ? ` and ${w.from.length - 3} more` : ""}</small></span></a></li>`).join("")}</ul>`
}

const BACK = `<p class="back"><a class="button quiet" href="/">${icon("chevron-left")}Back</a></p>`

export function skillList(skills: Skill[]): string {
  return `<h1>Skills</h1><p class="about">${skills.length} your AI tools can use here</p>
<ul class="notes">${skills.map(k => `<li><a href="${to("/skill", { name: k.name })}" data-s="${esc(k.name)}"><span class="what">${esc(k.name)}</span></a></li>`).join("")}</ul>`
}

export const skillPanel = (k: Skill) => `<p class="back"><a class="button quiet" href="/?show=skills">${icon("chevron-left")}Back to the skills</a></p>
<h1>${esc(k.name)}</h1><p class="about">A skill your AI tool has</p><p>${esc(k.about || "It has no description.")}</p>
<p class="about">Ask for it by name in Claude Code or Codex.</p>`

export function notePanel(g: Graph, at: number | undefined, note: Note, history: string[], resolve: (name: string) => string | undefined): string {
  // A first heading that only repeats the title is not shown twice.
  const lines = note.text.split("\n"), repeats = headingIn(lines[0]) === note.title
  const dot = at === undefined ? undefined : g.dots[at]
  return `${BACK}
<article>
<h1>${esc(note.title)}</h1>
<div class="about">${dot ? `<span class="${hue(dot.topic)} topic">${esc(g.topics[dot.topic].name)}</span>` : ""}${when(note.updated)}${chips(note.tags)}</div>
<div class="text">${render(repeats ? lines.slice(1).join("\n") : note.text, { id: note.id, href: ({ name, whole, path }) => {
    const exact = whole ? resolve(whole) : undefined, id = exact ?? resolve(name)
    if (exact) return { href: noteAt(exact), made: true, whole: true }
    if (id) return { href: noteAt(id), made: true }
    // A new note goes in the main folder, where a link to a file in another folder would not find it.
    return { href: path && name.includes("/") ? "" : to("/new", { title: name.replace(/^.*\//, "") }), made: false }
  } })}</div>
</article>
<div class="actions"><a class="button" href="${to("/edit", { id: note.id })}">Edit</a>
<form method="post" action="/delete"><input type="hidden" name="id" value="${esc(note.id)}"><input type="hidden" name="version" value="${note.version}"><button class="quiet">Delete</button></form></div>
<h2>${dot?.near.length ? `Linked with ${dot.near.length} ${dot.near.length === 1 ? "note" : "notes"}` : "Not linked with another note yet"}</h2>
${dot?.near.length ? `<ul class="notes">${dot.near.map(i => dotRow(g, i)).join("")}</ul>` : ""}
${history.length ? `<details><summary>Earlier versions (${history.length})</summary><ul>${history.map(at => `<li><a href="${to("/earlier", { id: note.id, at })}">Until ${when(timeOf(at))}</a></li>`).join("")}</ul></details>` : ""}
<p class="where"><code>${esc(note.id)}</code></p>`
}

export function newPanel({ title = "", text = "", tags = "" }: { title?: string; text?: string; tags?: string }, problem = ""): string {
  return `<h1>New note</h1>${problem ? `<p class="problem" role="alert">${esc(problem)}</p>` : ""}
<form class="write" method="post" action="/new"${problem ? " data-unsaved" : ""}>
<label for="title">Title</label><input id="title" name="title" value="${esc(title)}" required maxlength="300"${title.trim() ? "" : ` autofocus${problem ? ' aria-invalid="true"' : ""}`}>
<label for="text">Note</label><textarea id="text" name="text" rows="14"${title.trim() ? " autofocus" : ""} aria-describedby="how">
${esc(text)}</textarea>
<p id="how" class="about">Put [[a title]] in the text to link to that note.</p>
<label for="tags">Tags, with commas between them</label><input id="tags" name="tags" value="${esc(tags)}" aria-describedby="first">
<p id="first" class="about">The first tag is its topic, which gives it a colour on the map.</p>
<div class="actions"><button>Save</button><a href="/">Cancel</a></div>
</form>`
}

export function editPanel(note: Note, typed?: string): string {
  const stale = typed !== undefined
  return `<h1>Edit ${esc(note.title)}</h1>
${stale ? `<p class="problem" role="alert">This note changed somewhere else while you were writing. Nothing has been saved. The note as it is now is under your text: copy across what you need, then save.</p>` : ""}
<form class="write" method="post" action="/edit"${stale ? " data-unsaved" : ""}>
<input type="hidden" name="title" value="${esc(note.title)}"><input type="hidden" name="tags" value="${esc(note.tags.join(", "))}">
<input type="hidden" name="id" value="${esc(note.id)}"><input type="hidden" name="version" value="${note.version}">
<label for="text">${stale ? "Your text" : "Note"}</label><textarea id="text" name="text" rows="20" autofocus>
${esc(typed ?? note.text)}</textarea>
${stale ? `<h2>The note as it is now</h2><pre>${esc(note.text)}</pre>` : ""}
<div class="actions"><button>Save</button><a href="${noteAt(note.id)}">Cancel</a></div>
</form>`
}

export function earlierPanel(note: Note, at: string, now: string): string {
  return `<h1>${esc(note.title)}</h1><p class="about">As it was until ${when(timeOf(at))}</p>
<pre>${esc(note.text)}</pre>
<form class="actions" method="post" action="/restore"><input type="hidden" name="id" value="${esc(note.id)}"><input type="hidden" name="at" value="${esc(at)}"><input type="hidden" name="version" value="${now}"><button>Put this version back</button><a href="${now ? noteAt(note.id) : "/deleted"}">Cancel</a></form>`
}

export function deletedPanel(notes: { id: string; at: string }[]): string {
  return `<h1>Deleted notes</h1>
${notes.length ? `<ul class="notes">${notes.map(n => `<li><a href="${to("/earlier", n)}"><span class="mark gone"></span><span class="what">${esc(n.id.replace(/\.md$/, ""))}<small>Deleted ${when(timeOf(n.at))}</small></span></a></li>`).join("")}</ul>` : `<p class="about">Nothing has been deleted.</p>`}`
}

export const problemPanel = (message: string, id?: string) => `<h1>${esc(message)}</h1><p data-keep><a href="${id ? noteAt(id) : "/"}">${id ? "See the note as it is now" : "Back to your notes"}</a></p>`

export const gonePanel = (id: string, at: string) => `<h1>${esc(id.replace(/^.*\/|\.md$/g, ""))} has been deleted</h1><p>Its last version is kept, so you can read it and put it back.</p>
<div class="actions" data-keep><a class="button" href="${to("/earlier", { id, at })}">See the note</a><a href="/">Back to your notes</a></div>`

/** All that somebody gets who may not see the notes. */
export const shutPage = (panel: string) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Second brain</title>
<link rel="stylesheet" href="/style.css">
</head>
<body class="shut">
<main id="panel">${panel}</main>
</body>
</html>
`
export const strangerPanel = () => `<h1>This second brain belongs to somebody else.</h1><p>If it is yours, you are signed in with another account.</p><p><a class="button" href="/.auth/logout?post_logout_redirect_uri=/">Use another account</a></p>`

export const refreshPanel = () => `<h1>Refresh this page</h1><p>Second brain has been updated since you opened it.</p>`

/** `taken` are notes left alone because another note has the name, and `left` counts files that are not notes. */
export type Brought = { came: number; same: number; taken: string[]; big: string[]; odd: string[]; left: number }
const some = (n: number) => `${n} ${n === 1 ? "note" : "notes"}`

export const bringPanel = (problem = "") => `<h1>Bring notes in</h1>${problem ? `<p class="problem" role="alert">${esc(problem)}</p>` : ""}
<p>Copy in notes you have already, such as an Obsidian folder. A note is a file that ends in <code>.md</code>. Pictures and other files are left out, and a note that is here already is never replaced.</p>
<form class="bring" method="post" action="/bring" enctype="multipart/form-data"><input type="hidden" name="dates" value="">
<label for="whole">A folder, with the folders in it</label><input id="whole" name="whole" type="file" webkitdirectory>
<label for="some">Or some files</label><input id="some" name="some" type="file" accept=".md" multiple>
<noscript><p class="about">Scripts are off in this browser, so it sends every file you choose, and the ones that are not notes are thrown away after that.</p><button>Send all of it</button></noscript>
<div class="actions"><button disabled>Bring them in</button><a href="/">Cancel</a></div>
</form>`

export const broughtPanel = ({ came, same, taken, big, odd, left }: Brought) => `<h1>${came ? `Brought in ${some(came)}` : "Nothing new to bring in"}</h1>
${same ? `<p>${some(same)} ${same === 1 ? "was" : "were"} here already.</p>` : ""}${left ? `<p>${left} other ${left === 1 ? "file was" : "files were"} left out.</p>` : ""}
${taken.length ? `<p>${taken.length === 1 ? "This one was" : "These were"} left out, because a different note here has the same name. To bring one in, change its name first.</p><ul class="plain">${taken.slice(0, 100).map(t => `<li>${esc(t)}</li>`).join("")}</ul>` : ""}
${big.length ? `<p>Left out, because a note can be 5 MB at most:</p><ul class="plain">${big.map(t => `<li>${esc(t)}</li>`).join("")}</ul>` : ""}${odd.length ? `<p>Left out, because their names cannot be used here. Give them a shorter or plainer name first:</p><ul class="plain">${odd.map(t => `<li>${esc(t)}</li>`).join("")}</ul>` : ""}
<p data-keep><a class="button" href="/">See your notes</a></p>`
