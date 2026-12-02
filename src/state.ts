import type { Post } from './types.js'

/** Ruling paused-after (2026-12-01): an in-progress post with no update reads "paused" after 4 hours. Read at view time,
 *  so nothing has to run to mark it, and nothing is ever written. "Paused" is a plain state, never a warning. */
export const PAUSED_AFTER_MS = 4 * 60 * 60 * 1000
export type PostState = 'in-progress' | 'paused' | 'done'

/** How a post reads at `now`: done when it carries no progress, paused 4 hours after it started, else in progress.
 *  A clock behind the start reads in progress. */
export function postState(post: Pick<Post, 'progress'>, now: Date): PostState {
  const p = post.progress
  if (!p || p.state !== 'in-progress') return 'done'
  return now.getTime() - Date.parse(p.startedAt) >= PAUSED_AFTER_MS ? 'paused' : 'in-progress'
}
