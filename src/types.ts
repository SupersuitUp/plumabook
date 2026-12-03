/** One piece of proof: a pinned GitHub URL for a record a post names. `n` is only read from posts stored before 0.4.0. */
export interface Proof { n?: number; url: string; repo: string; ref: string }
/** A range of a post's words that opens a URL: JS string indices, start inclusive, end exclusive. */
export interface CaptionLink { start: number; end: number; url: string }
/** A picture or clip a post carries (up to ten): its path under the app's storage, a clip's poster, and where it came from. A post with none draws a proof card. */
export interface Media { type: 'image' | 'video'; path: string; poster?: string; source: 'committed' | 'local-model' | 'recorded'; recipe?: Record<string, unknown> }
export const MEDIA_MAX = 10
/** What a working post carries while the work is open: when it started, the superproject it is for, and the session doing
 * it (so that session's Mac can find its own open post and update it). The post loses it when it is rewritten as finished. */
export interface Progress { state: 'in-progress'; startedAt: string; superproject: string; session: string }
export interface Post {
  key: string
  /** The member whose Pluma posted it: the key of the machine that sent it, never read from the body. */
  author: string
  kind: string
  at: string
  text: string
  caption: string
  media: Media[]
  proofs: Proof[]
  /** Which of the words open which page. Every claim's words link to a proof (proof.ts). */
  links?: CaptionLink[]
  repos: string[]
  /** What the proof card shows when there is no picture. */
  card?: { repo: string; line: string; files: number; added: number; removed: number }
  removed?: { by: string; at: string }
  /** Only on a `working` post: the work is open. It carries no proof and claims nothing done. */
  progress?: Progress
}

/** The kinds a Pluma may post; each member can switch each one off (all on until they do). `working` is a post about
 * work still open: it carries its progress and no proof. */
export const KINDS = ['shipped', 'milestone', 'codified', 'kudos-wins', 'dream', 'ask', 'note', 'working'] as const
export type KindSwitch = Record<string, boolean>

/** One post as the feed draws it: the post, its pictures and clips as links that open for an hour, and its conversation in brief. */
export interface FeedPost {
  post: Post
  media: { type: 'image' | 'video'; url: string; posterUrl: string | null; source: Media['source'] }[]
  /** Each emoji put on the post, how many, and whether the reader put one. */
  reactions: { emoji: string; count: number; mine: boolean }[]
  messages: number
  /** The newest message, for the preview under the card. */
  last: { by: string; text: string; pluma: boolean } | null
}
