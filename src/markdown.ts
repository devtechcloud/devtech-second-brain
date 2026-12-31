import { posix } from "node:path"
import MarkdownIt from "markdown-it"

/**
 * What a note links to: a [[name]], or a [file](path.md) as a path without its ending.
 * [[C# tips]] may be a title or a heading in a note, so `whole` is what was written, and is looked for first.
 */
export type Link = { name: string; path: boolean; whole?: string }
/** Which note is being shown, and how to turn a link into an address. */
type Env = { id: string; href: (link: Link) => { href: string; made: boolean; whole?: boolean } }

// Raw HTML in a note is shown as text. The page's content policy is the second lock.
// A new line stays a new line, as people who type on a phone expect, and as Obsidian shows it.
const markdown = new MarkdownIt({ html: false, linkify: true, breaks: true })
// Without this, a mention of notes.md becomes a link to a website, because .md is also a country.
markdown.linkify.set({ fuzzyLink: false })
markdown.renderer.rules.image = (tokens, i) => `<span class="picture">Picture: ${markdown.utils.escapeHtml(tokens[i].content || String(tokens[i].attrGet("src") ?? ""))}</span>`
markdown.inline.ruler.before("link", "note_link", (state, silent) => {
  const found = /^\[\[([^[\]|\n]+)(?:\|([^[\]\n]+))?\]\]/.exec(state.src.slice(state.pos, state.pos + 1000))
  if (!found) return false
  if (!silent) {
    const whole = found[1].trim(), [, name, heading] = /^(.*?)#(?=\S)(.*)$/.exec(whole)?.map(s => s.trim()) ?? [, whole]
    state.push("link_open", "a", 1).meta = { name, path: false, ...whole === name ? {} : { whole }, ...found[2] ? { alias: true } : {} }
    state.push("text", "", 0).content = found[2] ?? (name && heading ? `${name} › ${heading}` : name || heading || found[1])
    state.push("link_close", "a", -1)
  }
  state.pos += found[0].length
  return true
})

// "- [ ] flour" is something to do, and "- [x] flour" is done.
markdown.core.ruler.after("inline", "checklist", state => {
  state.tokens.forEach((t, i) => {
    const first = t.children?.[0], box = first?.type === "text" && state.tokens[i - 2]?.type === "list_item_open" ? /^\[([ xX])\]\s+/.exec(first.content) : null
    if (!first || !box) return
    first.content = first.content.slice(box[0].length)
    state.tokens[i - 2].attrSet("class", "task")
    const mark = new state.Token("html_inline", "", 0)
    mark.content = box[1] === " " ? '<span class="box" role="img" aria-label="To do"></span>' : '<span class="box done" role="img" aria-label="Done">✓</span>'
    t.children!.unshift(mark)
  })
})

// The title of the note is the page's one main heading, so the highest heading inside it is the next one down.
markdown.core.ruler.push("headings", state => {
  const all = state.tokens.filter(t => t.type === "heading_open" || t.type === "heading_close"), top = all.reduce((least, t) => Math.min(least, Number(t.tag.slice(1))), 6)
  for (const t of all) t.tag = `h${Math.min(Number(t.tag.slice(1)) - top + 2, 6)}`
})

/** The note that a link in the text means, or nothing if it leads somewhere else. */
function linkOf(token: { meta: unknown; attrGet: (name: string) => string | number | null }, id: string): Link | undefined {
  if (token.meta) return token.meta as Link
  const file = /^(?![a-z][a-z\d+.-]*:|\/)([^#?]+\.md)(?:#.*)?$/i.exec(String(token.attrGet("href") ?? ""))?.[1]
  if (!file) return
  let name = file
  try { name = decodeURIComponent(file) } catch { /* as it was written */ }
  return { name: posix.join(posix.dirname(id), name).slice(0, -3), path: true }
}

markdown.renderer.rules.link_open = (tokens, i, options, env, self) => {
  const { id, href: address } = env as unknown as Env, link = linkOf(tokens[i], id)
  if (link) {
    const { href, made, whole } = address(link)
    if (whole && !tokens[i].meta?.alias) tokens[i + 1].content = link.whole!
    if (href) tokens[i].attrSet("href", href)
    else tokens[i].attrs = null
    // [[#Heading]] is a place in this same note, which is on the screen already.
    if (!made && !link.name) tokens[i].attrs = null
    else if (!made) {
      tokens[i].attrSet("class", "unmade")
      tokens[i].attrSet("title", href ? "Make this note" : "There is no such file")
    }
  }
  return self.renderToken(tokens, i, options)
}

export const render = (text: string, env: Env): string => markdown.render(text, env)

/** Found by the parser that shows the note, so that the map and the page agree about what is a link and what is code. */
export function linksIn(id: string, text: string): Link[] {
  if (!/\[\[|\.md/i.test(text)) return []
  return markdown.parse(text, {}).flatMap(t => t.children ?? []).flatMap(t => t.type === "link_open" ? linkOf(t, id) ?? [] : []).filter(l => l.name || l.whole)
}
