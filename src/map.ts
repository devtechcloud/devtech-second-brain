import type { Graph } from "./brain.ts"

/** Where everything sits on the map. Distances are parts of the map's radius, and angles are clockwise from the top. */
export type Spot = { angle: number; radius: number }
export type Sector = { start: number; end: number }
export type Layout = { sectors: Sector[]; dots: Spot[]; spacing: number; skills: Spot[]; wanted: Spot[]; clocks: Spot[]; tags: Spot[]; edge: number }

export const RINGS = { skills: [0.135, 0.25], notes: [0.31, 0.62], topics: 0.67, clocks: 0.74, tags: 0.86, tagNames: 0.965 } as const

/** Fill a slice of a ring row by row from the inside. Gives fewer than asked for when they do not fit. */
export function rows(count: number, { start, end }: Sector, [inside, outside]: readonly [number, number], spacing: number): Spot[] {
  const spots: Spot[] = []
  for (let r = inside; spots.length < count && r <= outside + 1e-9; r += spacing) {
    const full = Math.max(Math.floor((end - start) * r / spacing), 1), seats = Math.min(full, count - spots.length), step = (end - start) / full
    // A short last row keeps the same spacing and sits in the middle.
    const pad = step * (full - seats) / 2
    for (let i = 0; i < seats; i++) spots.push({ angle: start + pad + step * (i + 0.5), radius: r })
  }
  return spots
}

function fill(count: number, sector: Sector, ring: readonly [number, number], widest: number): Spot[] {
  for (let spacing = widest; spacing > 0.004; spacing *= 0.94) {
    const spots = rows(count, sector, ring, spacing)
    if (spots.length === count) return spots
  }
  return rows(count, sector, ring, 0.004)
}

const round = (n: number, radius: number, i: number): Spot => ({ angle: 2 * Math.PI * i / n, radius })

/** `skills` is how many there are, and `clocks` holds the topic of each note that changed lately. */
export function layout(graph: Graph, skills = 0, clocks: number[] = []): Layout {
  const { topics, dots } = graph, gap = topics.length > 1 ? 0.07 : 0
  // Flattened, so that one very large topic does not squeeze the others out.
  const weights = topics.map(t => Math.max(t.count ** 0.45, 1.6)), total = weights.reduce((a, b) => a + b, 0)
  let at = topics.length === 1 ? -Math.PI : 0
  const sectors = weights.map(w => {
    const size = w / total * 2 * Math.PI, sector = { start: at + gap / 2, end: at + size - gap / 2 }
    at += size
    return sector
  })
  // The most linked notes sit nearest the centre.
  const members = topics.map((_, t) => dots.map((d, i) => ({ t: d.topic, i, near: d.near.length })).filter(d => d.t === t).sort((a, b) => b.near - a.near || a.i - b.i).map(d => d.i))
  const placed: Spot[] = Array(dots.length)
  let spacing = 0.155
  for (; ; spacing *= 0.94) {
    const fits = sectors.map((s, t) => {
      const spots = rows(members[t].length, s, RINGS.notes, spacing)
      members[t].forEach((dot, i) => { placed[dot] = spots[i] ?? { angle: (s.start + s.end) / 2, radius: RINGS.notes[1] } })
      return spots.length === members[t].length
    })
    if (fits.every(Boolean) || spacing < 0.004) break
  }
  // Whatever room is left over goes between the rows, so that a small brain fills the circle too.
  const [inside, outside] = [RINGS.notes[0], dots.length > 28 ? 0.6 : 0.55], last = Math.max(...placed.map(s => s.radius), inside)
  const stretch = Math.min((outside - inside) / Math.max(last - inside, 1e-9), 1.9)
  for (const s of placed) s.radius = last - inside < 1e-9 ? (inside + outside) / 2 : inside + (s.radius - inside) * stretch
  const inner = fill(skills + graph.wanted.length, { start: 0, end: 2 * Math.PI }, RINGS.skills, skills ? 0.06 : 0.09)
  return {
    sectors, dots: placed, spacing, skills: inner.slice(0, skills), wanted: inner.slice(skills),
    clocks: clocks.map((topic, i) => {
      const { start, end } = sectors[topic], place = clocks.slice(0, i).filter(t => t === topic).length, all = clocks.filter(t => t === topic).length
      return { angle: start + (end - start) * (place + 0.5) / all, radius: RINGS.clocks }
    }),
    tags: graph.tags.map((_, i) => round(graph.tags.length, RINGS.tags, i)),
    // With nothing on the outer rings, the notes fill the space.
    edge: graph.tags.length ? 1 : clocks.length ? 0.79 : 0.71,
  }
}
