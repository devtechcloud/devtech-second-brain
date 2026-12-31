// Makes the page feel like an app. Without it, every link and form still works.
const $ = s => document.querySelector(s)
const tip = document.body.appendChild(Object.assign(document.createElement("div"), { id: "tip", hidden: true }))
tip.setAttribute("aria-hidden", "true")
const small = matchMedia("(max-width: 1179px)")
/** A phone, where the map has no rings round the notes. */
const bare = matchMedia("(max-width: 599px), (max-width: 1179px) and (max-height: 500px)")
const BUILD = document.documentElement.dataset.build
let over = null, trip = 0, going = false, pending = 0, seeking = null, wait, here = location.pathname + location.search

/** On a wide screen a list of notes is put away, because the map shows the same ones, until somebody asks for it. */
const lister = $("#list"), tucked = () => !small.matches && $("#panel").dataset.list !== undefined && document.documentElement.classList.contains("away")
function listed(open) {
  document.documentElement.classList.toggle("away", !open)
  lister.setAttribute("aria-expanded", open)
}
/** Which list the button opens. */
const naming = () => lister.setAttribute("aria-label", `List: ${$("#panel h1").textContent}, ${$("#panel .about")?.textContent ?? ""}`)
let kept = ""
try { kept = localStorage.getItem("list") } catch { /* This browser keeps nothing, so it starts put away. */ }
listed(kept === "open")
naming()
// A press beside the menu only closes it.
let closing = false
addEventListener("pointerdown", e => { closing = CSS.supports("selector(:popover-open)") && $("#rest").matches(":popover-open") && !e.target.closest("#rest, #more") }, true)
addEventListener("click", e => {
  if (!closing || !e.detail) return
  closing = false
  e.preventDefault()
  e.stopImmediatePropagation()
}, true)
// Wider, all of the menu is on the left, and nothing may stay open over it.
small.addEventListener("change", () => $("#rest").hidePopover?.())
lister.addEventListener("click", () => {
  const open = lister.getAttribute("aria-expanded") !== "true"
  listed(open)
  try { localStorage.setItem("list", open ? "open" : "") } catch { /* As above. */ }
})

const numbers = s => s ? s.split(" ").map(Number) : []

/** Light up what the panel is about, or what the pointer is on. */
function light() {
  const map = $("#map"), panel = $("#panel")
  if (!map) return
  learn()
  const open = panel.dataset.focus === undefined ? null : Number(panel.dataset.focus)
  const focus = over?.n ?? (over && over.from !== null ? null : open), lines = seen.lines
  let lit = over?.from ?? (panel.dataset.lit === undefined ? null : numbers(panel.dataset.lit))
  if (focus !== null) lit = [focus, ...seen.dots[focus]?.near ?? []]
  const on = lit && new Set(lit)
  map.classList.toggle("some", !!on)
  map.classList.toggle("few", !!on && focus === null && on.size <= 12)
  for (const { e: l, a, b } of lines) {
    l.classList.toggle("mine", focus !== null && (a === focus || b === focus))
    l.classList.toggle("on", focus === null && !!on && on.has(a) && on.has(b))
    l.classList.toggle("by", focus === null && !!on && on.has(a) !== on.has(b))
  }
  for (const e of map.querySelectorAll("[data-n]")) {
    e.classList.toggle("on", !!on?.has(Number(e.dataset.n)))
    e.classList.toggle("focus", Number(e.dataset.n) === focus)
  }
  const skill = over?.skill ?? panel.dataset.skill
  map.classList.toggle("skilled", panel.dataset.skill !== undefined && focus === null)
  for (const e of map.querySelectorAll("[data-s]")) e.classList.toggle("on", e.dataset.s === skill)
  const waiting = new URLSearchParams(location.search).get("show") === "wanted"
  for (const e of map.querySelectorAll("[data-w]")) e.classList.toggle("on", over?.w === undefined ? waiting && !over : e.dataset.w === over.w)
  const tag = new URLSearchParams(location.search).get("tag")?.toLowerCase()
  for (const e of map.querySelectorAll("[data-t]")) e.classList.toggle("on", e.dataset.t === tag)
  for (const e of map.querySelectorAll(".topics a")) e.classList.toggle("on", over ? e.getAttribute("href") === over.key : e.getAttribute("href") === location.pathname + location.search)
  shown = { focus, on }
  label()
}

// ---- Moving around in the map

const stage = $("#stage"), still = matchMedia("(prefers-reduced-motion: reduce)"), pen = document.createElement("canvas").getContext("2d")
const HOME = { x: 0, y: 0, z: 1 }
/** How words and round buttons grow with the map: hardly, so that they never outgrow the notes. */
const grown = z => z ** -0.9
/** `view` is the middle of what can be seen, and how many times larger it is than the whole map. */
let view = HOME, flight = 0, target = null, seen, shown = { focus: null, on: null }

/** Read the map once, when it arrives. */
function learn() {
  const map = $("#map")
  if (seen?.map === map) return
  const glow = map.querySelectorAll(".glow circle"), topic = new Map([...map.querySelectorAll(".topics a")].flatMap(t => numbers(t.dataset.from).map(n => [n, t.dataset.name])))
  const dots = [...map.querySelectorAll(".dots a")].map((a, i) => {
    const c = a.firstElementChild
    return { a, parts: [c, glow[i]].filter(Boolean), x: c.cx.baseVal.value, y: c.cy.baseVal.value, r: c.r.baseVal.value, title: a.getAttribute("aria-label"), topic: topic.get(i), near: [], lines: [] }
  })
  const lines = [...map.querySelectorAll(".links path")].map(e => ({ e, a: Number(e.dataset.a), b: Number(e.dataset.b) }))
  for (const l of lines) for (const [from, to] of [[l.a, l.b], [l.b, l.a]]) { dots[from].near.push(to); dots[from].lines.push(l) }
  const at = c => ({ x: c.cx.baseVal.value, y: c.cy.baseVal.value }), skills = [...map.querySelectorAll(".skills a")].map(a => ({ a, ...at(a.firstElementChild), r: a.firstElementChild.r.baseVal.value, title: a.dataset.s }))
  // How far apart the notes are, from a few of them.
  const apart = dots.filter((_, i) => i % Math.ceil(dots.length / 60) === 0).map(d => Math.min(...dots.map(o => o === d ? Infinity : Math.hypot(o.x - d.x, o.y - d.y)))).sort((a, b) => a - b)
  const things = [{ x: 0, y: 0 }, ...dots, ...skills]
  const names = map.appendChild(document.createElementNS("http://www.w3.org/2000/svg", "g"))
  names.setAttribute("class", "names")
  map.classList.add("live")
  // Hundreds of small fades at once are what would make a large brain stutter.
  map.classList.toggle("large", dots.length > 300)
  seen = { map, dots, lines, names, skills, things, gap: apart[apart.length >> 1] ?? 100, spots: [], closest: 8, full: map.viewBox.baseVal.width / 2, out: 1, words: [], bent: null, order: dots.map((_, i) => i).sort((a, b) => dots[b].near.length - dots[a].near.length) }
  measure()
  draw()
}

/** The size of the words round the edge, which depends on how large the map is on the screen, and how close to go: until the names fit. */
function measure() {
  seen.out = bare.matches ? Number(seen.map.dataset.near) : seen.full
  const { width, height } = stage.getBoundingClientRect(), unit = Math.min(width, height) / (2 * seen.out)
  seen.closest = Math.min(Math.max(110 / (Math.min(seen.gap, 60) * unit || 1), 2.8), 8)
  // On a small phone the names grow, so that they can still be read.
  seen.map.style.setProperty("--word", `${Math.max(24, 11.5 / unit)}px`)
  seen.map.style.setProperty("--small-word", `${Math.max(19, 11 / unit)}px`)
  const words = [...seen.map.querySelectorAll("text:is(.topic, .tag)")]
  for (const e of words) e.style.fontSize = ""
  seen.words = words.map(e => {
    // Where its letters are, so that no other name is put over them.
    const at = Array.from({ length: e.getNumberOfChars() }, (_, i) => { const p = e.getStartPositionOfChar(i), q = e.getEndPositionOfChar(i); return [(p.x + q.x) / 2, (p.y + q.y) / 2] })
    return [e, parseFloat(getComputedStyle(e).fontSize), at, at[at.length >> 1]]
  })
}

function draw() {
  const { map, out, words } = seen, half = out / view.z, away = view.z > 1.001 || Math.hypot(view.x, view.y) > 1
  map.setAttribute("viewBox", `${view.x - half} ${view.y - half} ${half * 2} ${half * 2}`)
  // Things grow more slowly than the space between them, which is what makes room for the names.
  map.style.setProperty("--dot", view.z ** -0.75)
  map.style.setProperty("--chip-size", grown(view.z))
  map.style.setProperty("--thin", 1 / view.z)
  for (const [e, size] of words) e.style.fontSize = view.z === 1 ? "" : `${size * grown(view.z)}px`
  stage.classList.toggle("near", away)
  $('#zoom [data-zoom="all"]').setAttribute("aria-disabled", !away)
  $('#zoom [data-zoom="in"]').setAttribute("aria-disabled", view.z >= seen.closest - 0.01)
  $('#zoom [data-zoom="out"]').setAttribute("aria-disabled", view.z <= 1.001)
  label()
}

/** What is over the map, so that no name goes under it. */
const covers = () => [...small.matches ? [] : [$("#side"), $("#search"), ...tucked() ? [] : [$("#panel")]], $("#zoom")].map(e => { const b = e.getBoundingClientRect(); return [b.left - 4, b.top - 4, b.right + 4, b.bottom + 4] })
/** A long name keeps its end, which may be all that tells two of them apart. */
function brief(title) {
  const letters = [...title]
  return letters.length > 32 ? `${letters.slice(0, 19).join("").trimEnd()}…${letters.slice(-11).join("").trimStart()}` : title
}
/** The names that fit, beside their notes: of what is lit, or of everything once there is room. */
function label() {
  if (!seen) return
  const { map, names, dots, order, skills } = seen, m = map.getScreenCTM(), part = stage.getBoundingClientRect(), box = small.matches ? { left: part.left, right: part.right, top: part.top, bottom: part.bottom + 8 } : { left: 0, top: 0, right: innerWidth, bottom: innerHeight }
  if (!m || !part.width) return names.replaceChildren()
  const { focus, on } = shown, close = view.z > 1.6, crowd = !on && !(close || dots.length <= 12 || dots.length <= 28 && part.width > 440), chosen = $("#panel").dataset.skill, tooled = chosen !== undefined && (!over || over.skill !== undefined)
  const spot = (d, [x, y]) => [x * m.a + m.e, y * m.a + m.f, d.r * m.a * view.z ** -0.75 * 1.4], under = crowd && !tooled ? [] : covers()
  const inside = ([, x, y]) => x > box.left + 8 && x < box.right - 8 && y > box.top + 8 && y < box.bottom - 8 && !under.some(t => x > t[0] && x < t[2] && y > t[1] && y < t[3])
  const near = crowd ? [] : order.filter(i => (!on || on.has(i)) && (i !== over?.n || over.named)).map(i => [dots[i], ...spot(dots[i], where(i)), i]).filter(inside)
  if (focus !== null) near.sort((a, b) => (b[4] === focus) - (a[4] === focus))
  const tools = close && (!on || tooled) ? skills.filter(k => k.title !== over?.skill || over.named).map(k => [k, ...spot(k, [k.x, k.y])]).filter(inside).sort((a, b) => (b[0].title === chosen) - (a[0].title === chosen)) : []
  const all = [...near, ...tools], taken = all.map(([, x, y, r]) => [x - r, y - r, x + r, y + r])
  if (all.length) {
    const less = view.z === 1 ? 1 : grown(view.z)
    for (const [, size, at, middle] of seen.words) for (const p of at) {
      const x = (middle[0] + (p[0] - middle[0]) * less) * m.a + m.e, y = (middle[1] + (p[1] - middle[1]) * less) * m.a + m.f, r = size * less * m.a / 2
      taken.push([x - r, y - r, x + r, y + r])
    }
    taken.push(...under)
    if (!on || tooled) for (const c of map.querySelectorAll(`.centre .disc, .wanted circle${tools.length ? "" : ", .skills circle"}`)) { const b = c.getBoundingClientRect(); taken.push([b.left, b.top, b.right, b.bottom]) }
  }
  pen.font = "500 13px system-ui, sans-serif"
  // A name that is pointed at stays under the pointer.
  const held = over?.named && !drag?.on && seen.spots.find(([a]) => a.getAttribute("href") === over.key), fresh = [], spots = []
  for (const [d, x, y, r, i] of all) {
    if (fresh.length === 80) break
    const title = brief(d.title), w = pen.measureText(title).width / 2 + 2
    const place = held && held[0] === d.a ? [(held[1] + held[3]) / 2 * m.a + m.e, (held[2] + held[4]) / 2 * m.a + m.f]
      : [[x, y + r + 9], [x, y - r - 9], [x + r + w + 3, y], [x - r - w - 3, y], [x + w * 0.6, y + r + 9], [x - w * 0.6, y + r + 9], [x + w * 0.6, y - r - 9], [x - w * 0.6, y - r - 9]].find(([a, b]) => a - w > box.left && a + w < box.right && b - 8 > box.top && b + 8 < box.bottom
        && !taken.some(t => a - w < t[2] && a + w > t[0] && b - 8 < t[3] && b + 8 > t[1]))
    if (!place) continue
    taken.push([place[0] - w, place[1] - 8, place[0] + w, place[1] + 8])
    spots.push([d.a, (place[0] - w - m.e) / m.a, (place[1] - 9 - m.f) / m.a, (place[0] + w - m.e) / m.a, (place[1] + 9 - m.f) / m.a])
    const text = document.createElementNS("http://www.w3.org/2000/svg", "text")
    text.textContent = title
    // Scaled, not given a tiny size: the letters of a tiny font are set further apart.
    text.setAttribute("transform", `translate(${(place[0] - m.e) / m.a} ${(place[1] + 4.5 - m.f) / m.a}) scale(${1 / m.a})`)
    text.setAttribute("class", i === undefined ? d.title === chosen ? "open" : "tool" : on ? i === focus ? "lit open" : "lit" : "")
    fresh.push(text)
  }
  seen.spots = spots
  names.replaceChildren(...fresh)
}

/** Keep the map from being lost off the edge, and always keep something of it in sight. */
function within({ x, y, z }) {
  z = Math.min(Math.max(z, 1), seen.closest)
  const far = Math.hypot(x, y), most = seen.out * (1.12 - 1 / z), k = far > most ? most / far : 1, reach = seen.out / z * 0.55
  x *= k
  y *= k
  if (z < 1.3) return { x, y, z }
  let nearest, close = Infinity
  for (const t of seen.things) { const d = Math.hypot(t.x - x, t.y - y); if (d < close) { close = d; nearest = t } }
  if (close > reach) { x = nearest.x + (x - nearest.x) * reach / close; y = nearest.y + (y - nearest.y) * reach / close }
  return { x, y, z }
}
/** Stop where the map is now. */
function halt() {
  cancelAnimationFrame(flight)
  target = null
}
function go(to, quick = still.matches) {
  halt()
  const from = view, start = performance.now(), end = to === HOME ? HOME : within(to)
  if (quick) { view = end; return draw() }
  // What was under the pointer will not be there for long.
  unpoint()
  target = end
  const step = now => {
    const t = Math.min(Math.max((now - start) / 450, 0), 1), k = 1 - (1 - t) ** 4
    view = t === 1 ? end : { x: from.x + (end.x - from.x) * k, y: from.y + (end.y - from.y) * k, z: from.z * (end.z / from.z) ** k }
    draw()
    if (t < 1) flight = requestAnimationFrame(step)
    else target = null
  }
  flight = requestAnimationFrame(step)
}
/** Go to what the panel is about: a note with those it is linked with, a topic, the skills, or what a search has found. */
function aim(quick) {
  const { focus, lit, skill } = $("#panel").dataset, on = focus !== undefined ? [Number(focus), ...seen.dots[focus]?.near ?? []] : numbers(lit), spots = skill === undefined ? on.map(i => seen.dots[i]).filter(Boolean) : seen.skills
  if (!spots.length) return go(HOME, quick)
  const xs = spots.map(d => d.x), ys = spots.map(d => d.y), [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  const z = Math.min(2 * seen.out / (Math.max(right - left, bottom - top) + (skill === undefined ? 130 : 40)), Math.min(seen.closest, 3.4))
  go(z < 1.2 ? HOME : { x: (left + right) / 2, y: (top + bottom) / 2, z }, quick)
}
/** Zoom, and keep what is under this point of the screen where it is. */
function closer(clientX, clientY, times, quick = true) {
  const p = new DOMPoint(clientX, clientY).matrixTransform(seen.map.getScreenCTM().inverse()), z = Math.min(Math.max(view.z * times, 1), seen.closest), k = view.z / z
  go(z === 1 ? HOME : { x: p.x + (view.x - p.x) * k, y: p.y + (view.y - p.y) * k, z }, quick)
}
/** The buttons and keys. Each press counts, also while the last one is still on its way, and going in goes towards the notes. */
function zoom(how) {
  const from = target ?? view, z = Math.min(Math.max(from.z * (how === "in" ? 1.6 : 1 / 1.6), 1), seen.closest)
  if (how === "all" || z === 1) return go(HOME)
  if (how === "out") return go({ ...from, z })
  const { on } = shown, to = $("#panel").dataset.skill !== undefined && seen.skills.length ? seen.skills : seen.dots.filter((_, i) => !on?.size || on.has(i))
  const d = to.reduce((best, d) => !best || Math.hypot(d.x - from.x, d.y - from.y) < Math.hypot(best.x - from.x, best.y - from.y) ? d : best, null) ?? HOME, k = from.z / z / 2
  go({ x: d.x + (from.x - d.x) * k, y: d.y + (from.y - d.y) * k, z })
}

// Pull a note out of the crowd, and what it is linked with comes a little way too. Let go, and it goes back.
const where = i => { const d = seen.dots[i], by = seen.bent?.get(i); return by ? [d.x + by[0], d.y + by[1]] : [d.x, d.y] }
function bend(n, dx, dy) {
  const near = seen.dots[n].near.map(i => [i, [dx * 0.22, dy * 0.22]])
  seen.bent = new Map([...near, [n, [dx, dy]]])
  const lines = new Set()
  for (const i of seen.bent.keys()) {
    const [x, y] = where(i)
    for (const c of seen.dots[i].parts) { c.setAttribute("cx", x); c.setAttribute("cy", y) }
    for (const l of seen.dots[i].lines) lines.add(l)
  }
  for (const { e, a, b } of lines) {
    const [ax, ay] = where(a), [bx, by] = where(b)
    e.setAttribute("d", `M${ax} ${ay}Q${(ax + bx) * 0.225} ${(ay + by) * 0.225} ${bx} ${by}`)
  }
  label()
}
let back = 0
/** Finish at once if another note is pulled while the last one is still on its way back. */
function release(n, quick) {
  cancelAnimationFrame(back)
  const map = seen, [dx, dy] = seen.bent?.get(n) ?? [0, 0], start = performance.now()
  seen.pulled = quick ? undefined : n
  const home = () => { seen.bent = null; seen.pulled = undefined; stage.classList.remove("pulling") }
  if (quick || still.matches) { bend(n, 0, 0); return home() }
  const step = now => {
    if (seen !== map) return
    const t = Math.min(Math.max((now - start) / 360, 0), 1), k = (1 - t) ** 4
    bend(n, dx * k, dy * k)
    if (t < 1) back = requestAnimationFrame(step)
    else home()
  }
  back = requestAnimationFrame(step)
}

const fingers = new Map()
let drag = null, moved = false
stage.addEventListener("pointerdown", e => {
  moved = false
  if (e.button || !e.target.closest("#map")) return
  // A second finger zooms, so a note that the first one was pulling goes home.
  if (drag?.n !== undefined && seen.bent?.has(drag.n)) { release(drag.n, true); over = null; light() }
  fingers.set(e.pointerId, { x: e.clientX, y: e.clientY })
  // On the whole map a finger scrolls the page. Nearer, it can pull a note as well.
  const a = e.pointerType === "touch" && !stage.classList.contains("near") || e.target.closest(".tagged a, .clocks a, .topics a, .centre") ? null : nearest(e), n = a?.closest(".dots") ? Number(a.dataset.n) : undefined
  // Catch a note that is still on its way back where it is.
  if (n !== undefined && n === seen.pulled) cancelAnimationFrame(back)
  drag = { x: e.clientX, y: e.clientY, view, on: false, n, base: n !== undefined && seen.bent?.get(n) || [0, 0] }
})
function dragging(e) {
  const finger = fingers.get(e.pointerId)
  if (!finger) return
  Object.assign(finger, { x: e.clientX, y: e.clientY })
  if (fingers.size > 1) {
    drag.n = undefined
    const [p, q] = fingers.values(), apart = Math.hypot(p.x - q.x, p.y - q.y), middle = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }
    if (drag.apart) {
      const { a } = seen.map.getScreenCTM()
      halt()
      view = within({ ...view, x: view.x - (middle.x - drag.middle.x) / a, y: view.y - (middle.y - drag.middle.y) / a })
      closer(middle.x, middle.y, apart / drag.apart)
    }
    Object.assign(drag, { apart, middle })
    moved = true
    return
  }
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y
  if (!drag.on) {
    // One finger on the whole map scrolls the page.
    if (Math.hypot(dx, dy) < 5 || e.pointerType === "touch" && !stage.classList.contains("near")) return
    drag.on = moved = true
    halt()
    drag.view = view
    stage.setPointerCapture(e.pointerId)
    stage.classList.add(drag.n === undefined ? "moving" : "pulling")
    tip.hidden = true
    if (drag.n !== undefined) {
      if (seen.pulled !== undefined && seen.pulled !== drag.n) { release(seen.pulled, true); stage.classList.add("pulling") }
      over = { key: "pulled", n: drag.n, named: true }
      light()
    }
  }
  const { a } = seen.map.getScreenCTM()
  if (drag.n !== undefined) {
    // It stays on the map, wherever the pointer goes.
    const b = stage.getBoundingClientRect(), x = Math.min(Math.max(e.clientX, b.left + 12), b.right - 12), y = Math.min(Math.max(e.clientY, b.top + 12), b.bottom - 12)
    bend(drag.n, drag.base[0] + (x - drag.x) / a, drag.base[1] + (y - drag.y) / a)
  }
  else { view = within({ ...drag.view, x: drag.view.x - dx / a, y: drag.view.y - dy / a }); draw() }
}
function drop(e) {
  if (!fingers.delete(e.pointerId)) return
  if (drag?.n !== undefined && seen.bent?.has(drag.n)) release(drag.n)
  stage.classList.remove("moving")
  const [left] = fingers.values()
  // The finger that stays after a pinch goes on moving the map.
  drag = left ? { ...left, view, on: false, base: [0, 0] } : null
}
for (const name of ["pointerup", "pointercancel"]) document.addEventListener(name, drop)
// The end of a drag is not a press. A key press on a link has no `detail`.
document.addEventListener("click", e => {
  if (!moved || !e.detail || !e.target.closest?.("#stage")) return
  moved = false
  e.preventDefault()
  e.stopImmediatePropagation()
}, true)
stage.addEventListener("dragstart", e => e.preventDefault())
stage.addEventListener("wheel", e => {
  // Where the page itself scrolls, it goes on doing so. A pinch on a trackpad comes with ctrlKey.
  if (!e.target.closest("#map") || small.matches && !e.ctrlKey) return
  e.preventDefault()
  if (drag?.on && drag.n !== undefined) return
  tip.hidden = true
  closer(e.clientX, e.clientY, Math.exp(-Math.max(Math.min(e.deltaY * (e.deltaMode ? 16 : 1), 120), -120) * (e.ctrlKey ? 0.01 : 0.0025)))
  // Whoever is moving the map at the same time goes on from here.
  if (drag) Object.assign(drag, { view, x: e.clientX, y: e.clientY })
}, { passive: false })
stage.addEventListener("dblclick", e => { if (e.target.closest("#map") && !e.target.closest("a[href]") && !nearest(e)) closer(e.clientX, e.clientY, 1.8, still.matches) })
$("#zoom").addEventListener("click", e => { const how = e.target.closest("button")?.dataset.zoom; if (how) zoom(how) })
$("#zoom").hidden = false
new ResizeObserver(() => { if (seen) { measure(); draw() } }).observe(stage)

// ---- Going from page to page

const PRESSABLE = "a[href], button, input, textarea, summary"

const NUMBERS = ["data-n", "data-key", "data-focus", "data-lit"]

/** Whether two parts say the same, whatever number each note has on the map by now. */
function alike(...parts) {
  const [a, b] = parts.map(part => {
    const bare = part.cloneNode(true)
    for (const e of [bare, ...bare.querySelectorAll("[data-n], details")]) for (const name of [...NUMBERS, "open"]) e.removeAttribute(name)
    return bare
  })
  return a.isEqualNode(b)
}

let quieten
/** Tell people who cannot see the page what has happened, and with `shown` everybody else too. */
function say(text, shown = false) {
  clearTimeout(quieten)
  $("#said").textContent = text
  $("#said").classList.toggle("shown", shown)
  if (shown) quieten = setTimeout(() => $("#said").classList.remove("shown"), 5000)
}
/** Whether the brain is running. The page shows it as well. */
const CLOUD = document.documentElement.hasAttribute("data-cloud")
async function lost(yes, still = () => true) {
  // In the cloud the brain is seldom stopped. More often the sign-in has run out, or another account is in this browser.
  const why = yes && CLOUD ? await signedIn() : "", now = !yes ? "" : why === "yes" || !why ? "lost" : why
  // Asking takes a moment, and what failed may no longer be wanted by then.
  if (!still() || now === (document.body.dataset.lost ?? "")) return
  $("#again")?.remove()
  if (now) document.body.dataset.lost = now
  else delete document.body.dataset.lost
  const kept = typed() ? " What you typed is still here." : ""
  const words = { lost: CLOUD ? "The brain cannot be reached. Check your connection." : "The brain has stopped.", out: "You have been signed out.", other: "You are signed in as somebody else." }[now]
  if (now && CLOUD) {
    const note = Object.assign(document.createElement("p"), { id: "again", textContent: words + kept })
    const [to, name] = { out: ["/", "Sign in again"], other: [SWITCH, "Use another account"] }[now] ?? []
    if (to) note.append(" ", Object.assign(document.createElement("a"), { href: to, target: "_blank", textContent: name }), ", then come back to this tab.")
    document.body.append(note)
  }
  say(now ? words + kept : "The brain is back.")
}
const SWITCH = "/.auth/logout?post_logout_redirect_uri=/"
/** Whether Azure still knows whose browser this is: "yes", "out", "other", or "" when nothing answers. */
const signedIn = () => fetch("/key", { redirect: "manual" }).then(a => a.ok ? "yes" : a.type === "opaqueredirect" || a.status === 401 ? "out" : a.status === 403 ? "other" : "", () => "")

/** Put the newer part in place. Whoever is on a link or a button in it stays there. */
function put(id, fresh) {
  const next = fresh.getElementById(id), now = document.getElementById(id)
  if (!next || !now) return
  const open = [...now.querySelectorAll("details")]
  next.querySelectorAll("details").forEach((d, i) => { d.open = !!open[i]?.open })
  if (alike(next, now)) {
    // Nothing to read has changed, so leave alone what somebody may have selected.
    const from = [next, ...next.querySelectorAll("[data-n]")];
    [now, ...now.querySelectorAll("[data-n]")].forEach((e, i) => NUMBERS.forEach(n => from[i].hasAttribute(n) ? e.setAttribute(n, from[i].getAttribute(n)) : e.removeAttribute(n)))
    return
  }
  const on = now.contains(document.activeElement) ? document.activeElement : null, href = on?.getAttribute("href"), place = on && [...now.querySelectorAll(PRESSABLE)].indexOf(on)
  now.replaceWith(next)
  if (!on) return
  const all = [...next.querySelectorAll(PRESSABLE)], same = href ? all.find(e => e.getAttribute("href") === href) : all[place]
  same?.focus({ preventScroll: true })
}

/** How far each page was scrolled when it was left, and the list that was open last. */
const places = new Map()
let list = "/"
history.scrollRestoration = "manual"
addEventListener("pagehide", () => { history.scrollRestoration = "auto" })
addEventListener("pageshow", () => { history.scrollRestoration = "manual" })

/** Swap the panels, and the map too when the notes have changed. With a `body`, send that first. */
async function show(url, how = {}) {
  // What somebody asked for is never overtaken by a look for news.
  if (how.quiet) return swap(url, how)
  pending++
  // Which search is on its way, if that is what was asked for last.
  const mine = seeking = how.typing || how.search ? {} : null
  // Nothing typed after this point would be kept, so wait for the answer.
  lock(true)
  try { await swap(url, how) } finally { if (seeking === mine) seeking = null; if (!--pending && !going) lock(false) }
}
const lock = yes => { for (const f of document.querySelectorAll("#panel .write :is(input:not([type=hidden]), textarea)")) f.readOnly = yes }
/** `quiet` is a look for news: it moves nothing. `keep` leaves the panel as it is. */
async function swap(url, { push = true, keep = false, quiet = false, typing = false, search = false, back = false, body }) {
  // News never takes the place of a search that is about to start.
  if (!quiet) {
    clearTimeout(wait)
    places.set(here, [$("#panel").scrollTop, scrollY])
    if (/^\/(\?|$)/.test(here)) list = here
  }
  const mine = ++trip, map = $("#map"), before = map && new Set([...map.querySelectorAll(".dots a")].map(a => a.getAttribute("href")))
  const wanted = () => mine === trip || body
  let answer, text
  try {
    answer = await fetch(url, { headers: { "x-map": map?.dataset.key ?? "", "x-build": BUILD }, ...body ? { method: "POST", body } : {} })
    text = await answer.text()
  } catch {
    // Stay here, with whatever is typed, until the brain is running again. A page that is no longer wanted says nothing.
    lost(true, wanted)
    return
  }
  const fresh = new DOMParser().parseFromString(text, "text/html"), to = !body ? url : answer.redirected ? new URL(answer.url).pathname + new URL(answer.url).search : null
  if (mine !== trip) return
  if ((!answer.headers.has("x-build") || CLOUD && answer.status === 403) && !(body && writing())) {
    // This is not from the brain, or it is for somebody else. What is on the page stays.
    lost(true, wanted)
    return
  }
  if (answer.headers.get("x-build") !== BUILD && to) {
    // The brain has been updated since this page was opened. Take all of the new page, never half of it.
    if (keep) return
    going = true
    location.assign(to)
    return
  }
  if (body && !to && writing() && !fresh.querySelector("#panel .write")) {
    // It was not saved, and there is nothing newer to show. What is typed stays.
    const problem = $("#panel .problem") ?? $("#panel .write").insertAdjacentElement("beforebegin", Object.assign(document.createElement("p"), { className: "problem" }))
    problem.setAttribute("role", "alert")
    problem.textContent = `${fresh.querySelector("h1")?.textContent ?? "Something went wrong."} Nothing has been saved, and your text is still here.`
    problem.scrollIntoView({ block: "nearest" })
    return
  }
  const scroll = $("#panel").scrollTop, rows = [$("#side"), ...document.querySelectorAll("#side ul")].map(e => [e.scrollLeft, e.scrollTop])
  put("side", fresh)
  for (const [i, e] of [$("#side"), ...document.querySelectorAll("#side ul")].entries()) if (rows[i]) [e.scrollLeft, e.scrollTop] = rows[i]
  if (!keep) { put("panel", fresh); naming() }
  // The form stays, but its note may have another number on the new map.
  else for (const name of NUMBERS) { const now = fresh.getElementById("panel")?.getAttribute(name); if (now === null || now === undefined) $("#panel").removeAttribute(name); else $("#panel").setAttribute(name, now) }
  if (fresh.getElementById("map")) {
    // When only news has come, what somebody is looking at stays where it is.
    const middle = map && quiet && view.z > 1 ? seen.dots.reduce((best, d) => !best || Math.hypot(d.x - view.x, d.y - view.y) < Math.hypot(best.x - view.x, best.y - view.y) ? d : best, null) : null
    if (map) map.replaceWith(fresh.getElementById("map"))
    else $("#stage").append(fresh.getElementById("map"))
    // A note that has just arrived, perhaps from an AI tool, shows itself.
    const come = before ? [...document.querySelectorAll(".dots a")].filter(a => !before.has(a.getAttribute("href"))) : []
    for (const a of come) a.classList.add("fresh")
    if (quiet && come.length) say(come.length === 1 ? `New note: ${come[0].getAttribute("aria-label")}` : `${come.length} new notes`, true)
    learn()
    const moved = middle && seen.dots.find(d => d.a.getAttribute("href") === middle.a.getAttribute("href"))
    if (moved) go({ ...view, x: view.x + moved.x - middle.x, y: view.y + moved.y - middle.y }, true)
  }
  if (push && to) history[to === location.pathname + location.search ? "replaceState" : "pushState"](null, "", to)
  here = location.pathname + location.search
  const pointed = over && quiet
  over = null
  tip.hidden = true
  if (!keep) {
    document.title = $("#panel").dataset.title
    if (quiet || typing) $("#panel").scrollTop = scroll
    else (tucked() ? lister : $("#panel [autofocus]") ?? $("#panel h1"))?.focus({ preventScroll: true })
    // Focus stays in the search box while somebody types, so say what was found.
    // What a search finds starts at its first result, however far down the list was.
    if ((typing || search) && small.matches && scrollY > sheetTop()) toNotes("auto")
    if (typing) say(`${$("#panel h1").textContent}: ${$("#panel .about")?.textContent ?? "nothing found"}`)
    else if (body && to) say({ "/delete": "Deleted. To get it back, open Deleted.", "/restore": "Put back" }[url] ?? "Saved", true)
    else if (!quiet) say("")
  }
  ready()
  chosenKind()
  light()
  if (!quiet) aim()
  if (pointed) repoint()
  const place = back && places.get(here)
  if (!place) return
  $("#panel").scrollTop = place[0]
  if (small.matches) scrollTo(0, place[1])
}

/** Bring the topic that is open into view in its row, without moving the page. */
function chosenKind() {
  const row = $("#side .kinds"), a = row?.querySelector("[aria-current]")
  if (!small.matches || !a) return
  const b = a.getBoundingClientRect(), c = row.getBoundingClientRect()
  if (b.left < c.left + 20 || b.right > c.right - 40) row.scrollLeft += b.left - c.left - 20
}
const writing = () => !!$("#panel .write")
/** A form, or a message, that must not be swapped for something newer behind the owner's back. */
const held = () => !!$('#panel :is(.write, .bring, [action="/restore"], [data-keep])')
/** On a small screen: the sheet down, so that you see where you are going on the map. */
const toMap = () => scrollTo({ top: 0, behavior: still.matches ? "auto" : "smooth" })
const sheetTop = () => parseFloat(getComputedStyle(document.body).paddingTop)
/** The sheet up, with what it shows from its top. */
const toNotes = (behavior = matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth") => scrollTo({ top: sheetTop(), behavior })
const leave = () => !typed() || confirm("Leave without saving what you have written?")
const typed = () => !!$("#panel [data-unsaved]") || [...document.querySelectorAll("#panel .write :is(input:not([type=hidden]), textarea)")].some(e => e.value !== e.defaultValue)

document.addEventListener("click", e => {
  const a = e.target.closest?.("a[href]")
  if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
  let url = new URL(a.getAttribute("href"), location.href)
  if (a.classList.contains("skip") && tucked()) listed(true)
  if (url.origin !== location.origin || a.getAttribute("target") || a.classList.contains("skip")) return
  if (url.pathname.startsWith("/.auth/")) {
    if (leave()) going = true
    else e.preventDefault()
    return
  }
  if (a.hasAttribute("download")) {
    // Signed out, this would leave the page for the sign-in, and take what is typed with it.
    if (!CLOUD || !e.isTrusted) return
    e.preventDefault()
    signedIn().then(how => how === "yes" ? a.click() : lost(true))
    return
  }
  e.preventDefault()
  if (!leave()) return
  $("#rest").hidePopover?.()
  const field = $("#search input")
  // Back to the list that was open, at the same place in it.
  const back = !!a.closest(".back")
  if (back && url.pathname + url.search === "/") url = new URL(list, location.href)
  field.value = url.searchParams.get("q") ?? ""
  show(url.pathname + url.search, { back }).then(() => {
    if (!small.matches || back && places.has(here)) return
    if (a.closest("#map, .kinds") || a.closest("#side") && url.pathname === "/") toMap()
    else if (a.closest("#side")) toNotes()
    // From a sheet that is down, the note opens beside the map. From one that is up, it opens at its top.
    else if (scrollY > 0 || $("#panel [autofocus]")) toNotes()
  })
})

// ---- The pointer

/** Whether the last thing found was found by its name. */
let byName = false
/** The note, or unwritten note, or skill nearest to the pointer, or the one whose name it is on, so that nobody has to hit a tiny dot exactly. */
function nearest(e) {
  const map = $("#map"), drawn = map?.getScreenCTM()
  if (!drawn) return null
  const { x, y } = new DOMPoint(e.clientX, e.clientY).matrixTransform(drawn.inverse()), reach = (e.pointerType === "touch" ? 24 : 14) / drawn.a
  // With a mouse, right on a note is that note, also where the name of another one is over it.
  let best = null, close = reach, on = false
  byName = false
  for (const a of map.querySelectorAll(e.pointerType === "touch" && !bare.matches ? ".dots a, .wanted a, .skills a, .clocks a, .tagged a" : ".dots a, .wanted a, .skills a")) {
    const c = a.firstElementChild, far = Math.hypot(c.cx.baseVal.value - x, c.cy.baseVal.value - y)
    if (far < close && !(a.dataset.s && e.pointerType !== "touch" && far > 9 / drawn.a)) { close = far; best = a; on = far < c.r.baseVal.value * view.z ** -0.75 * 1.3 }
  }
  for (const [a, left, top, right, bottom] of seen.spots) {
    const far = Math.hypot(Math.max(left - x, x - right, 0), Math.max(top - y, y - bottom, 0))
    if (far < close && (e.pointerType === "touch" || far === 0 && !on)) { close = far; best = a; byName = true }
  }
  return best
}
/** What a note is, in a few words. */
function about(a) {
  const d = a.closest(".dots") && seen.dots[a.dataset.n]
  return d ? `${d.topic ? `${d.topic}, ` : ""}${d.near.length || "no"} ${d.near.length === 1 ? "link" : "links"}` : ""
}

let last = null
document.addEventListener("pointermove", e => {
  last = e
  if (drag) dragging(e)
  if (drag?.on || e.pointerType === "touch") return
  const inMap = e.target.closest?.("#map"), row = e.target.closest?.("#panel .notes a:is([data-n], [data-s], [data-w])"), a = inMap ? e.target.closest(".centre, .tagged a, .clocks a, .topics a") ?? nearest(e) : null
  // Pointing at a topic in the list is the same as pointing at its name on the map.
  const side = e.target.closest?.("#side li a, #panel .tags a"), topic = side && [...document.querySelectorAll("#map :is(.topics, .tagged) a")].find(t => t.getAttribute("href") === side.getAttribute("href"))
  const now = a ?? row ?? topic ?? null
  inMap?.classList.toggle("point", !!a)
  if (a) {
    const more = about(a)
    tip.replaceChildren(Object.assign(document.createElement("b"), { textContent: a.getAttribute("aria-label") }), ...more ? [Object.assign(document.createElement("span"), { textContent: more })] : [])
    tip.hidden = false
    const c = (a.querySelector(".disc, text") ?? a.firstElementChild).getBoundingClientRect(), w = tip.offsetWidth, middle = seen.map.getBoundingClientRect()
    // Names round the edge are on the outer side, so the tip goes on the inner one.
    const under = a.closest(".tagged, .topics") && c.top + c.height / 2 < middle.top + middle.height / 2
    tip.style.left = `${Math.min(Math.max(c.left + c.width / 2 - w / 2, 8), innerWidth - w - 8)}px`
    tip.style.top = `${under ? c.bottom + 8 : Math.max(c.top - tip.offsetHeight - 8, 8)}px`
  } else tip.hidden = true
  const key = now?.getAttribute("href") ?? null
  if (key === (over?.key ?? null)) return
  over = now && (now.dataset.from !== undefined ? { key, w: now.dataset.w, from: numbers(now.dataset.from) } : now.dataset.s !== undefined ? { key, skill: now.dataset.s, from: null, named: !!a && byName } : now.dataset.n !== undefined ? { key, n: Number(now.dataset.n), named: !!a && byName } : now.dataset.w !== undefined ? { key, w: now.dataset.w, from: numbers(seen.map.querySelector(`.wanted [data-w="${now.dataset.w}"]`)?.dataset.from) } : { key, from: null })
  light()
})
function unpoint() {
  if (drag) return
  tip.hidden = true
  if (over) { over = null; light() }
}
document.documentElement.addEventListener("pointerleave", unpoint)
// The rows move under a pointer that stays still.
function repoint() {
  const under = last && last.pointerType !== "touch" && document.elementFromPoint(last.clientX, last.clientY)
  if (under) under.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: last.clientX, clientY: last.clientY, pointerType: last.pointerType }))
}
document.addEventListener("scroll", repoint, { capture: true, passive: true })
document.addEventListener("click", e => {
  if (!e.target.closest?.("#map") || e.target.closest("a[href]")) return
  const a = nearest(e)
  if (a) a.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }))
})

// ---- Search and keys

// The keyboard of a phone lies over the foot of the page, and over Save with it. Save then stands on the keyboard.
const seat = () => {
  const { height, offsetTop, scale } = visualViewport, page = document.documentElement, covered = page.clientHeight - height
  // Zooming in with two fingers also makes the visible part smaller, and is not a keyboard. Nor is a bar of the browser.
  const open = scale < 1.01 && covered > 100
  page.style.setProperty("--keyboard", `${open ? Math.round(covered) : 0}px`)
  // With the keyboard open the page can also be moved up behind it, and then less of its foot is covered.
  page.style.setProperty("--foot", `${open ? Math.max(0, Math.round(covered - offsetTop)) : 0}px`)
}
for (const what of ["resize", "scroll"]) globalThis.visualViewport?.addEventListener(what, seat)
// The box that is written in ends above Save, wherever the page was.
const clear = () => {
  const box = document.activeElement, bar = box?.matches(".write :is(input, textarea)") && box.form.querySelector(".actions")
  const under = bar && getComputedStyle(bar).position === "sticky" ? box.getBoundingClientRect().bottom - bar.getBoundingClientRect().top : 0
  if (under > 0) scrollBy({ top: under, behavior: "instant" })
}
// Not while the page is scrolled, or the title above could not be reached. The next letter puts it right.
globalThis.visualViewport?.addEventListener("resize", clear)
for (const what of ["focusin", "input"]) document.addEventListener(what, clear)

// The keyboard of a phone would cover what is found, so the sheet goes up to make room.
$("#search input").addEventListener("focus", () => { if (small.matches && scrollY < sheetTop()) toNotes() })
$("#search").addEventListener("input", e => {
  clearTimeout(wait)
  if (writing()) return
  wait = setTimeout(() => {
    if (writing()) return
    const url = e.target.value.trim() ? `/?q=${encodeURIComponent(e.target.value.trim())}` : "/"
    // One step back leaves the search, and returns to what was open before it.
    history[new URLSearchParams(location.search).has("q") ? "replaceState" : "pushState"](null, "", url)
    show(url, { push: false, typing: true })
  }, 180)
})
$("#search").addEventListener("submit", e => {
  e.preventDefault()
  clearTimeout(wait)
  if (!leave()) return
  const q = e.target.q.value.trim()
  show(q ? `/?q=${encodeURIComponent(q)}` : "/", { search: true })
})
document.addEventListener("keydown", e => {
  const field = /^(input|textarea)$/i.test(e.target.tagName)
  if (!field && !e.metaKey && !e.ctrlKey && !e.altKey) {
    const how = { "+": "in", "=": "in", "-": "out", 0: "all" }[e.key], way = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
    if (how) zoom(how)
    else if (way && stage.contains(e.target) && stage.classList.contains("near")) {
      e.preventDefault()
      go({ ...view, x: view.x + way[0] * seen.out / view.z / 3, y: view.y + way[1] * seen.out / view.z / 3 })
    }
  }
  if (e.key === "/" && !field) { e.preventDefault(); $("#search input").focus() }
  // Escape closes the menu first, and only that.
  if (e.key === "Escape" && CSS.supports("selector(:popover-open)") && $("#rest").matches(":popover-open")) return
  if (e.key === "Escape" && !writing() && !drag?.on) {
    // A search may be typed and not yet asked for, on its way, or open: each ends here.
    const search = !!seeking || !!$("#search input").value || new URLSearchParams(location.search).has("q")
    $("#search input").value = ""
    if (location.pathname + location.search === "/" && !search) go(HOME)
    else show("/", { search })
  }
})
addEventListener("popstate", () => {
  if (!leave()) {
    history.pushState(null, "", here)
    return
  }
  $("#search input").value = new URLSearchParams(location.search).get("q") ?? ""
  show(location.pathname + location.search, { push: false, back: true })
})
addEventListener("beforeunload", e => { if (typed() && !going) e.preventDefault() })
/** Only the notes that were chosen, with their folders and dates. Pictures and hidden files never leave this computer. */
function chosen(form) {
  const body = new FormData(), dates = {}
  let left = 0
  for (const input of form.querySelectorAll("[type=file]")) for (const file of input.files) {
    const path = file.webkitRelativePath || file.name
    if (!/\.md$/i.test(path) || path.split("/").slice(file.webkitRelativePath ? 1 : 0).some(p => p.startsWith(".") || p === "node_modules")) { left++; continue }
    dates[path] = file.lastModified
    body.append(input.name, file, path)
  }
  body.set("folder", form.folder.value)
  body.set("dates", JSON.stringify(dates))
  body.set("left", left)
  return body
}
/** Until this script runs, the form would send every file in the folder, so its button stays off. */
const ready = () => { for (const b of document.querySelectorAll(".bring .actions button")) b.disabled = false }
let sending = false
document.addEventListener("submit", async e => {
  if (e.target.getAttribute("method") !== "post") return
  e.preventDefault()
  if (sending) return
  sending = true
  const button = e.submitter ?? e.target.querySelector("button"), words = button.textContent, files = e.target.matches(".bring")
  const body = files ? chosen(e.target) : new URLSearchParams(new FormData(e.target))
  $("#panel .problem")?.remove()
  button.setAttribute("aria-busy", "true")
  if (e.target.matches(".write")) button.textContent = "Saving…"
  say("One moment…")
  try { await show(e.target.getAttribute("action"), { body }) } finally {
    sending = false
    button.removeAttribute("aria-busy")
    button.textContent = words
    if ($("#said").textContent === "One moment…") say("")
  }
  // The way to what was deleted is at the top of the map.
  if (small.matches && !document.body.dataset.lost) (e.target.getAttribute("action") === "/delete" && location.pathname === "/" ? toMap : toNotes)()
})

// ---- Notes that an AI tool, or another app, adds or changes

setInterval(async () => {
  if (document.hidden || sending || pending || fingers.size) return
  try {
    const now = trip, answer = await fetch("/key"), key = await answer.text(), url = location.pathname + location.search
    if (!answer.ok) throw 0
    lost(false)
    if (now === trip && !sending && !pending && !fingers.size && (key !== $("#map")?.dataset.key || url !== here)) await show(url, { push: false, keep: held(), quiet: true })
  } catch {
    lost(true)
  }
}, 4000)

ready()
chosenKind()
light()
aim(true)
// On a small screen the map comes first. Somebody who opens the address of a note wants the note.
if (small.matches && !scrollY && $(".back")) toNotes("auto")
