import type { Post } from './types.js'

// The proof rule, pure: a post names no record it cannot link. The app is the one authority on it; a member's Mac checks
// only that each proof exists on GitHub before it sends. An empty answer means the post passes.
const SUP: Record<string, number> = { '¹': 1, '²': 2, '³': 3, '⁴': 4, '⁵': 5, '⁶': 6, '⁷': 7, '⁸': 8, '⁹': 9 }
const PINNED = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(commit\/[0-9a-f]{7,40}|blob\/[0-9a-f]{7,40}\/.+|issues\/\d+|pull\/\d+|releases\/tag\/[\w.-]+)$/
// Whether a superscript mark sits right after the `len` characters at `i`.
// A commit hash needs a digit (so plain words like "defaced" are not hashes) and is read in any case; #12 is an issue number.
const HASH = /\b(?=[0-9a-f]*\d)[0-9a-f]{7,40}\b|#\d+/gi
const near = (text: string, i: number, len: number) => /[¹²³⁴⁵⁶⁷⁸⁹]/.test(text.slice(i + len, i + len + 3))

export function proofProblems(
  post: Pick<Post, 'text' | 'caption' | 'proofs' | 'kind'>,
  ctx: { doNotContact: string[]; recordNames: string[] },
): string[] {
  const out: string[] = []
  const words = `${post.text}\n${post.caption}`
  const low = words.toLowerCase()
  for (const p of post.proofs) if (!PINNED.test(p.url)) out.push(`proof ${p.n} is not pinned to a fixed version: ${p.url}`)
  const marks = new Set([...words].filter((c) => c in SUP).map((c) => SUP[c]))
  const have = new Set(post.proofs.map((p) => p.n))
  for (const m of marks) if (!have.has(m)) out.push(`mark ${m} has no proof`)
  for (const name of ctx.doNotContact) if (name && low.includes(name.toLowerCase())) out.push('names a do-not-contact person')
  for (const n of ctx.recordNames.map((r) => r.toLowerCase())) {
    // Every occurrence, not only the first: each must sit beside a mark.
    for (let i = low.indexOf(n); n && i >= 0; i = low.indexOf(n, i + n.length)) if (!near(low, i, n.length)) { out.push(`names the record "${n}" beside no proof mark`); break }
  }
  for (const m of words.matchAll(HASH)) if (!near(words, m.index ?? 0, m[0].length)) out.push(`names "${m[0]}" beside no proof mark`)
  if (post.kind === 'dream' && post.proofs.length < 2) out.push('a dream needs at least two proofs')
  // A note and a working post claim nothing done, so they carry no proof; every other post is finished work and needs one.
  const proofless = post.kind === 'note' || post.kind === 'working'
  if (post.kind === 'working' && post.proofs.length) out.push('a working post claims nothing done, so it carries no proof')
  if (!proofless && !post.proofs.length) out.push('a finished post needs at least one proof')
  return out
}

/** A text that can carry no proof mark (a card's line or repo, a Pluma's comment) must name no commit or issue number at all. */
export function bareHashProblems(label: string, text: string): string[] {
  return [...text.matchAll(HASH)].map((m) => `${label} names "${m[0]}" beside no proof mark`)
}
