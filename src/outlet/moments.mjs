// The outlet's two moments, pure. A session that claims a superproject opens one `working` post (no proof, nothing
// claimed done); the same session's landed lines become `shipped` posts with their commit as proof 1, and the newest one
// for each superproject takes the open post's key, so the open post is updated rather than joined by a second one.
// No model call and no network here: the words are the superproject's own title, its step and its landed lines.
import { createHash } from 'node:crypto'

const sha = (s) => createHash('sha256').update(s).digest('hex')
const low = (s) => String(s ?? '').trim().replace(/\s+/g, ' ').toLowerCase().replace(/[.\s]+$/, '')

/** The key of the open post one session makes for one superproject: the same pair always gives the same key. */
export const workingKey = (superproject, session) => `w-${sha(`${superproject}\n${session}`).slice(0, 20)}`

/** The in-progress post for a started moment, or null when the payload is not one or lacks a title, superproject or session. */
export function startedPost(p, _o = {}) {
  if (p?.moment !== 'started' || !low(p.title) || !p.superproject || !p.session) return null
  const text = `working on ${low(p.title)}.${p.step ? ` ${low(p.step)} is the first piece.` : ''}`
  return { key: workingKey(p.superproject, p.session), kind: 'working', at: p.at, text, caption: '', proofs: [], repos: [],
    progress: { state: 'in-progress', startedAt: p.at, superproject: p.superproject, session: p.session } }
}

/** A finished post for a superproject this session opened takes the open post's key. The open post is this member's own
 * (`own: true`), not removed (a removed key is refused forever, so the finished work would never post), and matched on
 * its progress: the same superproject AND the same session. Anything else leaves the post as it is. */
export function adoptOpenKey(post, openPosts, { session }) {
  const open = (openPosts ?? []).find((o) => o?.own === true && !o.removed && o.progress?.superproject === post.project && o.progress?.session === session && session)
  return open ? { ...post, key: open.key } : post
}

// A landed line's own words with no markdown and no "(by: ..; step: ..)" tail.
const TAIL = /\s*\((?:[^()]*\b(?:by|step):[^()]*)\)\s*$/i
export const lineOf = (text) => { let t = String(text ?? '').replace(/\*\*|`/g, '').trim(); while (TAIL.test(t)) t = t.replace(TAIL, ''); return t.replace(/\s+/g, ' ') }

// The time a finished post carries: a day with a time as that instant, a bare date at noon UTC.
export function atOf(day) {
  const d = String(day ?? '')
  if (/T/.test(d) && !Number.isNaN(Date.parse(d))) return new Date(d).toISOString()
  return /^\d{4}-\d{2}-\d{2}/.test(d) ? `${d.slice(0, 10)}T12:00:00.000Z` : null
}

/** The key a landed line posts under: the same formula a company's own composer uses for a shipped line, so the two never
 * post one line twice. */
export const shippedKey = (row) => sha(`shipped\n${row.commit}\n${row.text}`).slice(0, 16)

/** One shipped post for one landed line, with its commit in `repo` (owner/name) as proof 1. Null when the line has no
 * commit, no words or no time. `project` and `session` are for adoptOpenKey and are never sent. */
export function finishedPost(row, { repo }) {
  const line = low(lineOf(row?.text))
  const at = atOf(row?.day)
  if (!line || !at || !/^[0-9a-f]{7,40}$/.test(String(row?.commit ?? '')) || !/^[\w.-]+\/[\w.-]+$/.test(String(repo ?? ''))) return null
  const name = repo.split('/')[1]
  const url = `https://github.com/${repo}/commit/${row.commit}`
  return { key: shippedKey(row), kind: 'shipped', at, text: line, links: [{ start: 0, end: line.length, url }], caption: '', media: [],
    proofs: [{ url, repo: name, ref: row.commit }], repos: [name],
    project: row.project, session: row.session, adopt: false }
}

// The app's limits on one post: its text is at most 2000 characters, and a post carries at most 9 proofs.
export const TEXT_MAX = 2000
export const PROOFS_MAX = 9
// The app takes at most 8 links on one post, and a folded line is one link, so a fold keeps at most this many lines.
export const LINKS_MAX = 8

/** The ended moment's posts: ONE group for each superproject this session landed lines for (the named superprojects, or
 * all when none are named). The group is the newest line's post, carrying every line of that superproject in `lines`,
 * newest first. At publish time the group is folded into one post (foldLines): under the session's open post's key when
 * there is one, else under the newest line's own key. */
export function endedPosts(payload, rows, { repo }) {
  if (payload?.moment !== 'ended' || !payload.session) return []
  const only = Array.isArray(payload.superprojects) && payload.superprojects.length ? new Set(payload.superprojects) : null
  const groups = new Map()
  for (const row of rows ?? []) {
    if (row?.session !== payload.session || (only && !only.has(row.project))) continue
    const post = finishedPost(row, { repo })
    if (!post) continue
    if (!groups.has(row.project)) groups.set(row.project, [])
    groups.get(row.project).push(post)
  }
  const out = []
  for (const lines of groups.values()) {
    lines.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
    out.push({ ...lines[0], adopt: true, lines })
  }
  return out
}

/** One superproject's lines folded into ONE finished post under `key` (the session's open post, else the newest line's
 * own key): oldest line first, each line's words linked to its own proof. Within the app's limits (TEXT_MAX characters, PROOFS_MAX
 * proofs) the newest lines that fit are kept and the rest are named in `dropped`; a newest line too long on its own is cut
 * to fit with "...", so the text is never empty. -> { post, dropped } */
export function foldLines(lines, { key }) {
  const newest = [...(lines ?? [])].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
  const words = (p) => p.text
  const build = (kept) => {
    const oldest = [...kept].reverse()
    const proofs = oldest.map((p) => ({ ...p.proofs[0] }))
    let text = ''
    const links = []
    oldest.forEach((p, i) => {
      if (i) text += '. '
      links.push({ start: text.length, end: text.length + words(p).length, url: p.proofs[0].url })
      text += words(p)
    })
    return { text, proofs, links }
  }
  const kept = []
  for (const line of newest) {
    if (kept.length >= Math.min(PROOFS_MAX, LINKS_MAX)) break
    if (build([...kept, line]).text.length > TEXT_MAX) break
    kept.push(line)
  }
  // The newest line alone is longer than a post may be: it is cut to fit, with a plain ellipsis, never sent empty.
  if (!kept.length && newest.length) {
    kept.push({ ...newest[0], text: `${words(newest[0]).slice(0, TEXT_MAX - 3).trimEnd()}...` })
  }
  const { text, proofs, links } = build(kept)
  const repos = [...new Set(proofs.map((p) => p.repo))]
  const head = kept[0] ?? newest[0]
  return {
    post: { key, kind: 'shipped', at: head.at, text, links, caption: '', media: [], proofs, repos, project: head.project, session: head.session },
    dropped: newest.slice(kept.length),
  }
}
