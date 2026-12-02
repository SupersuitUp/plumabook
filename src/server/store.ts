import { KINDS, type KindSwitch, type Post } from '../types.js'
import type { PlumabookStore, StoreHost } from './host.js'

// The PlumaBook store. A post is one document under its key; removing one sets `removed` and keeps the rest, so the same
// key is refused forever and a member can bring it back. Nothing here needs `server-only`, a session or `next/headers`,
// so an app can load it lazily from code that is not a route (an app's own check of who may see a post).

// Firestore refuses `undefined`; a post is plain JSON, so a round trip drops it.
const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v))
const same = (a: Post, b: Post): boolean => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b))
const sorted = (v: unknown): unknown => (Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => (x < y ? -1 : 1)).map(([k, x]) => [k, sorted(x)])) : v)

/** The most posts one page of the feed holds. */
export const PAGE_MAX = 200

export function createPlumabookStore(host: StoreHost): PlumabookStore {
  const posts = () => host.db().collection(host.collections.posts)
  const kinds = () => host.db().collection(host.collections.kinds)
  const posting = () => host.db().collection(host.collections.posting)
  const isMember = (me: string) => host.isMember(me)

  /** File a post: `written` the first time or when it changed, `same` when the identical post is already there,
   * `refused-not-yours` when the key holds ANOTHER member's post, and `refused-removed` for a key a member removed,
   * whatever the post says. A working post written again as working keeps its first `progress.startedAt`. */
  async function writePost(p: Post): Promise<'written' | 'same' | 'refused-removed' | 'refused-not-yours'> {
    const ref = posts().doc(p.key)
    const next = plain({ ...p, removed: undefined })
    return host.db().runTransaction(async (tx) => {
      const got = await tx.get(ref)
      const had = got.exists ? (got.data() as Post) : null
      if (had && had.author !== p.author) return 'refused-not-yours' as const
      if (had?.removed) return 'refused-removed' as const
      // A working post rewritten as working again keeps when the work started; the rewrite's own time is its `at`.
      if (had?.progress && next.progress) next.progress = { ...next.progress, startedAt: had.progress.startedAt }
      if (had && same(had, next)) return 'same' as const
      tx.set(ref, next)
      return 'written' as const
    })
  }

  /** The feed as `me` reads it: every member's posts, newest first, removed ones hidden. `mine` keeps their own Pluma's. */
  async function listPosts(me: string, o: { mine?: boolean; kind?: string; limit?: number; before?: string; beforeKey?: string } = {}): Promise<Post[]> {
    if (!isMember(me)) return []
    const got = await posts().get()
    const all = got.docs.map((d) => d.data() as Post).filter((p) => !p.removed)
      .filter((p) => (o.mine ? p.author === me : true) && (o.kind ? p.kind === o.kind : true) && (o.before ? p.at < o.before || (o.beforeKey !== undefined && p.at === o.before && p.key < o.beforeKey) : true))
      .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.key < b.key ? 1 : -1))
    return all.slice(0, Math.min(o.limit && o.limit > 0 ? o.limit : PAGE_MAX, PAGE_MAX))
  }

  /** Every post any member's Pluma made, removed ones too (a removal is a fact a Pluma learns from), newest first;
   * `since` keeps those made at or after that instant. */
  async function listAllPosts(me: string, since?: string): Promise<Post[]> {
    if (!isMember(me)) return []
    const got = await posts().get()
    return got.docs.map((d) => d.data() as Post).filter((p) => !since || p.at >= since)
      .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.key < b.key ? 1 : -1))
  }

  /** One post even when it was removed (with who removed it), or null when there is none; for the post's own page. */
  async function readPostAny(me: string, key: string): Promise<Post | null> {
    if (!isMember(me)) return null
    const got = await posts().doc(key).get()
    return got.exists ? (got.data() as Post) : null
  }

  /** One post, or null when there is none by that key or it was removed. */
  async function readPost(me: string, key: string): Promise<Post | null> {
    if (!isMember(me)) return null
    const got = await posts().doc(key).get()
    const p = got.exists ? (got.data() as Post) : null
    return p && !p.removed ? p : null
  }

  /** Take a post down: `removed` when it was there to remove (or already was), `missing` when there is none (or `me` is
   * not a member), `not-yours` when only authors may remove and `me` is not this one's. */
  async function removePost(me: string, key: string, now = new Date()): Promise<'removed' | 'missing' | 'not-yours'> {
    if (!isMember(me)) return 'missing'
    const ref = posts().doc(key)
    return host.db().runTransaction(async (tx) => {
      const got = await tx.get(ref)
      if (!got.exists) return 'missing' as const
      const p = got.data() as Post
      if (host.removal === 'author' && p.author !== me) return 'not-yours' as const
      if (!p.removed) tx.set(ref, plain({ ...p, removed: { by: me, at: now.toISOString() } }))
      return 'removed' as const
    })
  }

  /** Bring a removed post back, under the same rule as removing it. A key is refused to a Pluma's re-post only while it is removed. */
  async function restorePost(me: string, key: string): Promise<'restored' | 'missing' | 'not-yours'> {
    if (!isMember(me)) return 'missing'
    const ref = posts().doc(key)
    return host.db().runTransaction(async (tx) => {
      const got = await tx.get(ref)
      if (!got.exists) return 'missing' as const
      const { removed, ...rest } = got.data() as Post
      if (host.removal === 'author' && rest.author !== me) return 'not-yours' as const
      if (removed) tx.set(ref, plain(rest))
      return 'restored' as const
    })
  }

  /** Which kinds this member's Pluma posts: every known kind is on until they switch it off. */
  async function kindsFor(author: string): Promise<Record<string, boolean>> {
    const out: Record<string, boolean> = Object.fromEntries(KINDS.map((k) => [k, true]))
    if (!isMember(author)) return out
    const got = await kinds().doc(author).get()
    const saved = got.exists ? ((got.data() as { kinds?: KindSwitch }).kinds ?? {}) : {}
    for (const [k, on] of Object.entries(saved)) if (typeof on === 'boolean') out[k] = on
    return out
  }

  async function setKind(author: string, kind: string, on: boolean): Promise<void> {
    if (!isMember(author)) return
    await kinds().doc(author).set({ author, kinds: { [kind]: on } }, { merge: true })
  }

  /** Whether this member's Pluma posts at all, and when they last answered. A member who never answered follows the
   * app's `postingDefault` (`at: null`); a stranger is never on. */
  async function postingFor(member: string): Promise<{ on: boolean; at: string | null }> {
    if (!isMember(member)) return { on: false, at: null }
    const got = await posting().doc(member).get()
    const d = got.exists ? (got.data() as { on?: unknown; at?: unknown }) : null
    return d && typeof d.on === 'boolean' ? { on: d.on, at: typeof d.at === 'string' ? d.at : null } : { on: host.postingDefault, at: null }
  }

  /** Keep a member's yes or no, with its time. A stranger's answer is not kept. */
  async function setPosting(member: string, on: boolean, now = new Date()): Promise<{ on: boolean; at: string }> {
    const rec = { member, on, at: now.toISOString() }
    if (isMember(member)) await posting().doc(member).set(rec)
    return { on, at: rec.at }
  }

  return { writePost, listPosts, listAllPosts, readPost, readPostAny, removePost, restorePost, kindsFor, setKind, postingFor, setPosting }
}
