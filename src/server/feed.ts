import type { FeedPost, Post } from '../types.js'
import type { HandlerHost } from './host.js'

// What the feed screen and the command line read: the posts a member sees, each with its pictures as links, the marks
// on it and how many messages sit under it. Reading a conversation is never news and never a write.

const PLUMA = ':pluma'

export function createFeed(host: Pick<HandlerHost, 'store' | 'discussion' | 'signedUrl'>) {
  const discussionOf = async (me: string, key: string) => {
    const d = await host.discussion.get(me, key)
    return { messages: d.messages ?? [], reactions: d.reactions ?? [] }
  }

  async function feedPost(me: string, post: Post): Promise<FeedPost> {
    const [d, media] = await Promise.all([
      discussionOf(me, post.key),
      Promise.all(post.media.map(async (m) => {
        const [url, posterUrl] = await Promise.all([host.signedUrl(m.path).catch(() => null), m.poster ? host.signedUrl(m.poster).catch(() => null) : Promise.resolve(null)])
        return url ? { type: m.type, url, posterUrl, source: m.source } : null
      })),
    ])
    const counts = new Map<string, { count: number; mine: boolean }>()
    for (const m of d.reactions) { const c = counts.get(m.emoji) ?? { count: 0, mine: false }; counts.set(m.emoji, { count: c.count + 1, mine: c.mine || m.by === me }) }
    const last = d.messages.at(-1)
    return {
      post, media: media.filter((m): m is NonNullable<typeof m> => m !== null),
      reactions: [...counts].map(([emoji, c]) => ({ emoji, ...c })),
      messages: d.messages.length,
      last: last ? { by: last.by, text: last.text, pluma: last.by.endsWith(PLUMA) } : null,
    }
  }

  /** The feed as `me` reads it: newest first, removed posts hidden; `mine` is their own Pluma's. */
  async function readFeed(me: string, o: { mine?: boolean; kind?: string; limit?: number; before?: string; beforeKey?: string } = {}): Promise<FeedPost[]> {
    return Promise.all((await host.store.listPosts(me, o)).map((p) => feedPost(me, p)))
  }

  /** One post as the feed draws it, or null when there is none (or it was removed). */
  async function readFeedPost(me: string, key: string): Promise<FeedPost | null> {
    const p = await host.store.readPost(me, key)
    return p ? feedPost(me, p) : null
  }

  /** Every post, with what came back on each, for a Pluma's next run: author, marks, each message (so a "pluma, ..." comment
   * can be read), whether it was removed, and a working post's progress (so its session's Mac can find its open post). */
  async function postsWithReactions(me: string, posts: Post[]) {
    return Promise.all(posts.map(async (p) => {
      const d = await discussionOf(me, p.key)
      return { key: p.key, author: p.author, own: p.author === me, kind: p.kind, at: p.at, reactions: d.reactions, messages: d.messages.map((m) => ({ by: m.by, text: m.text, at: m.at, pluma: m.by.endsWith(PLUMA) })), removed: !!p.removed, ...(p.progress ? { progress: p.progress } : {}) }
    }))
  }

  return { feedPost, readFeed, readFeedPost, postsWithReactions }
}
