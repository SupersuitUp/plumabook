import { MEDIA_MAX, type Media } from '../types.js'
import { Refusal } from './http.js'

// A post's pictures and clips, up to ten: the pure half. They never travel in the post's body (a clip would pass the
// host's body limit): a member's Mac asks the app for an upload ticket for each file (the app's uploadTicket, a signed
// PUT for a path under its media folder), puts the bytes straight to storage, then posts with
// `media: [{ type, path, poster?, source, recipe? }]`. Signing and checking the bucket stay in the app.

/** The `media` a Pluma sent, checked for shape (a 400); whether the paths are the app's own is mediaProblems'. */
export function parseMedia(raw: unknown): Media[] {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw)) throw new Refusal('media must be a list', 400)
  if (raw.length > MEDIA_MAX) throw new Refusal(`a post holds at most ${MEDIA_MAX} pictures and clips`, 400)
  return raw.map((v, i): Media => {
    const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
    if (o.type !== 'image' && o.type !== 'video') throw new Refusal(`media ${i + 1}: type is image or video`, 400)
    if (typeof o.path !== 'string' || !o.path || o.path.length > 300) throw new Refusal(`media ${i + 1}: path is the path an upload ticket gave`, 400)
    if (o.poster !== undefined && (o.type !== 'video' || typeof o.poster !== 'string' || o.poster.length > 300)) throw new Refusal(`media ${i + 1}: only a video has a poster, as a path`, 400)
    const source = o.source === 'committed' || o.source === 'recorded' ? o.source : 'local-model'
    return { type: o.type, path: o.path, ...(typeof o.poster === 'string' ? { poster: o.poster } : {}), source, ...(o.recipe && typeof o.recipe === 'object' && !Array.isArray(o.recipe) ? { recipe: o.recipe as Record<string, unknown> } : {}) }
  })
}

/** What is wrong with where the media sits: every path must be under `prefix`, the app's PlumaBook folder (nothing
 * else is a post's to show). */
export function mediaProblems(media: Media[], prefix: string): string[] {
  const out: string[] = []
  for (const m of media) for (const p of [m.path, m.poster]) {
    if (p === undefined) continue
    if (!p.startsWith(prefix) || p.includes('..')) out.push(`${p} is not under ${prefix}: send files only through an upload ticket`)
  }
  return out
}
