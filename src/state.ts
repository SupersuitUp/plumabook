import type { Post } from './types.js'

/** Ruling paused-after (2026-12-01): an in-progress post with no update reads "paused" after 4 hours. Read at view time,
 *  so nothing has to run to mark it, and nothing is ever written. "Paused" is a plain state, never a warning. */
export const PAUSED_AFTER_MS = 4 * 60 * 60 * 1000
export type PostState = 'in-progress' | 'paused' | 'done'

/** How a post reads at `now`: done when it carries no progress, paused once 4 hours pass with no update, else in progress.
 *  The last update is the later of the post's `at` (each rewrite sets it) and its progress's `startedAt`; `at` may be left
 *  out, and then the start is the last update. A clock behind the last update reads in progress. */
export function postState(post: Pick<Post, 'progress'> & Partial<Pick<Post, 'at'>>, now: Date): PostState {
  const p = post.progress
  if (!p || p.state !== 'in-progress') return 'done'
  const at = post.at ? Date.parse(post.at) : Number.NaN
  const last = Number.isNaN(at) ? Date.parse(p.startedAt) : Math.max(at, Date.parse(p.startedAt))
  return now.getTime() - last >= PAUSED_AFTER_MS ? 'paused' : 'in-progress'
}
