import type { CaptionLink, Post } from './types.js'

// The proof rule, pure: every record a post's words name, and every commit hash or issue number, sits inside a linked
// range whose URL is one of the post's pinned proofs. Superscript marks are retired (0.4.0). An empty answer passes.
const PINNED = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(commit\/[0-9a-f]{7,40}|blob\/[0-9a-f]{7,40}\/.+|issues\/\d+|pull\/\d+|releases\/tag\/[\w.-]+)$/
// A commit hash needs a digit (so plain words like "defaced" are not hashes) and is read in any case; #12 is an issue number.
const HASH = /\b(?=[0-9a-f]*\d)[0-9a-f]{7,40}\b|#\d+/gi
const MARK = /[¹²³⁴⁵⁶⁷⁸⁹]/

export const isPinned = (url: string): boolean => PINNED.test(url)

const inside = (links: CaptionLink[], proofUrls: Set<string>, i: number, len: number) =>
  links.some((l) => proofUrls.has(l.url) && l.start <= i && i + len <= l.end)

export function proofProblems(
  post: Pick<Post, 'text' | 'caption' | 'proofs' | 'kind' | 'links'>,
  ctx: { doNotContact: string[]; recordNames: string[] },
): string[] {
  const out: string[] = []
  const text = post.text
  const caption = post.caption ?? ''
  const links = post.links ?? []
  for (const p of post.proofs) if (!isPinned(p.url)) out.push(`proof ${p.ref} is not pinned to a fixed version: ${p.url}`)
  if (MARK.test(text) || MARK.test(caption)) out.push('proof marks are retired: link the words instead')
  links.forEach((l, i) => {
    let https = false
    try { https = new URL(l.url).protocol === 'https:' } catch { /* not a URL */ }
    if (!https) out.push(`link ${i + 1} is not an https link`)
    if (!(Number.isInteger(l.start) && Number.isInteger(l.end) && l.start >= 0 && l.start < l.end && l.end <= text.length)) out.push(`link ${i + 1} does not sit inside the words`)
  })
  const proofUrls = new Set(post.proofs.filter((p) => isPinned(p.url)).map((p) => p.url))
  const low = text.toLowerCase()
  const lowCaption = caption.toLowerCase()
  for (const name of ctx.doNotContact) if (name && `${low}\n${lowCaption}`.includes(name.toLowerCase())) out.push('names a do-not-contact person')
  for (const n of ctx.recordNames.map((r) => r.toLowerCase())) {
    if (!n) continue
    for (let i = low.indexOf(n); i >= 0; i = low.indexOf(n, i + n.length)) {
      if (!inside(links, proofUrls, i, n.length)) { out.push(`names the record "${n}" outside a link to its proof`); break }
    }
    if (lowCaption.includes(n)) out.push(`the caption names the record "${n}", and a caption carries no link`)
  }
  for (const m of text.matchAll(HASH)) if (!inside(links, proofUrls, m.index ?? 0, m[0].length)) out.push(`names "${m[0]}" outside a link to its proof`)
  for (const m of caption.matchAll(HASH)) out.push(`the caption names "${m[0]}", and a caption carries no link`)
  const proofless = post.kind === 'note' || post.kind === 'working'
  if (post.kind === 'working' && post.proofs.length) out.push('a working post claims nothing done, so it carries no proof')
  if (!proofless && !post.proofs.length) out.push('a finished post needs at least one proof')
  if (!proofless && post.proofs.length && !links.some((l) => proofUrls.has(l.url))) out.push('a finished post links its words to at least one proof')
  if (post.kind === 'dream') {
    if (post.proofs.length < 2) out.push('a dream needs at least two proofs')
    else if (!post.proofs.every((p) => links.some((l) => l.url === p.url))) out.push('a dream links every proof it carries')
  }
  return out
}

/** Words that carry no link (a card's line or repo, a Pluma's comment) must name no commit or issue number at all. */
export function bareHashProblems(label: string, text: string): string[] {
  return [...text.matchAll(HASH)].map((m) => `${label} names "${m[0]}", and it carries no link`)
}
