import { proofContext } from '../context.js'
import { DNC_UNSET, dncSet } from '../dnc.js'
import { wordsRefusal } from '../gate.js'
import { bareHashProblems, proofProblems } from '../proof.js'
import { KINDS, type Post, type Progress, type Proof } from '../types.js'
import { createFeed } from './feed.js'
import type { HandlerHost } from './host.js'
import { handle as handleWith, jsonObject, Refusal } from './http.js'
import { mediaProblems, parseMedia } from './media.js'

// The PlumaBook doors. A member on the phone is the session; a member's Mac (the command line, their Pluma) is the
// agent key, which acts as exactly one person. The screens' doors take either, so every screen action has a command
// that sends the same request; the agent door for posts takes only the key.

const SLUG = /^[a-z][a-z0-9-]{0,31}$/
const KEY = /^[A-Za-z0-9_-]{1,64}$/
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/
const SUPERPROJECT = /^[\w.-]{1,100}$/
const SESSION = /^[\w-]{1,64}$/

const str = (v: unknown, max: number, what: string, min = 0): string => {
  if (typeof v !== 'string' || v.length < min || v.length > max) throw new Refusal(`${what} must be text of ${min === 0 ? 'at most' : `${min} to`} ${max} characters`, 400)
  return v
}

/** The post a Pluma sent, checked for shape. The author is never read from the body: it is the key's member. */
export function parsePost(raw: unknown, author: string): Post {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Refusal('send { post: {...} }', 400)
  const b = raw as Record<string, unknown>
  const key = str(b.key, 64, 'key', 1)
  if (!KEY.test(key)) throw new Refusal('a post key is letters, numbers, dashes and underscores, at most 64', 400)
  const kind = str(b.kind, 32, 'kind', 1)
  if (!SLUG.test(kind)) throw new Refusal('a kind is lowercase letters, numbers and dashes, starting with a letter', 400)
  const rawAt = str(b.at, 40, 'at', 1)
  if (!ISO.test(rawAt) || Number.isNaN(Date.parse(rawAt))) throw new Refusal('at must be an ISO time', 400)
  const at = new Date(rawAt).toISOString()
  if (!Array.isArray(b.proofs) || b.proofs.length > 9) throw new Refusal('proofs must be a list of at most 9', 400)
  const proofs = b.proofs.map((p, i): Proof => {
    const o = (p && typeof p === 'object' ? p : {}) as Record<string, unknown>
    const n = Number.isInteger(o.n) && (o.n as number) >= 1 && (o.n as number) <= 9 ? (o.n as number) : undefined
    return { ...(n ? { n } : {}), url: str(o.url, 400, `proof ${i + 1} url`, 1), repo: str(o.repo, 100, `proof ${i + 1} repo`, 1), ref: str(o.ref, 100, `proof ${i + 1} ref`, 1) }
  })
  const repos = Array.isArray(b.repos) ? b.repos.map((r) => str(r, 100, 'a repo name', 1)).slice(0, 20) : [...new Set(proofs.map((p) => p.repo))]
  const post: Post = { key, author, kind, at, text: str(b.text, 2000, 'text', 1), caption: str(b.caption ?? '', 400, 'caption'), media: [], proofs, repos }
  if (b.links !== undefined) {
    if (!Array.isArray(b.links) || b.links.length > 8) throw new Refusal('links must be a list of at most 8', 400)
    post.links = b.links.map((l, i) => {
      const o = (l && typeof l === 'object' ? l : {}) as Record<string, unknown>
      if (!Number.isInteger(o.start) || !Number.isInteger(o.end)) throw new Refusal(`link ${i + 1}: start and end must be whole numbers`, 400)
      return { start: o.start as number, end: o.end as number, url: str(o.url, 500, `link ${i + 1} url`, 1) }
    })
  }
  const c = b.card as Record<string, unknown> | undefined
  if (c && typeof c === 'object') {
    const n = (v: unknown) => (Number.isFinite(v) && (v as number) >= 0 ? Math.floor(v as number) : 0)
    post.card = { repo: str(c.repo, 100, 'card repo'), line: str(c.line, 300, 'card line'), files: n(c.files), added: n(c.added), removed: n(c.removed) }
  }
  // A working post carries its progress, and only a working post does. Rewriting the key as a finished post drops it.
  if (kind === 'working') post.progress = parseProgress(b.progress)
  else if (b.progress !== undefined && b.progress !== null) throw new Refusal('progress belongs only on a working post', 400)
  return post
}

function parseProgress(raw: unknown): Progress {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Refusal('a working post carries its progress: { state: \'in-progress\', startedAt, superproject, session }', 400)
  const o = raw as Record<string, unknown>
  if (o.state !== 'in-progress') throw new Refusal('progress state must be in-progress', 400)
  const startedAt = str(o.startedAt, 40, 'progress startedAt', 1)
  if (!ISO.test(startedAt) || Number.isNaN(Date.parse(startedAt))) throw new Refusal('progress startedAt must be an ISO time', 400)
  const superproject = str(o.superproject, 100, 'progress superproject', 1)
  if (!SUPERPROJECT.test(superproject)) throw new Refusal('progress superproject is letters, numbers, dots, dashes and underscores, at most 100', 400)
  const session = str(o.session, 64, 'progress session', 1)
  if (!SESSION.test(session)) throw new Refusal('progress session is letters, numbers, dashes and underscores, at most 64', 400)
  return { state: 'in-progress', startedAt: new Date(startedAt).toISOString(), superproject, session }
}

const isKind = (k: string) => (KINDS as readonly string[]).includes(k)

export function createPlumabookHandlers(host: HandlerHost) {
  const { store } = host
  const { readFeed, readFeedPost, postsWithReactions } = createFeed(host)
  const env = () => host.env ?? process.env
  // The app's own refusals ADD to the module's: a Refusal always reaches the caller with its words.
  const handle = (fn: () => Promise<Response>) => handleWith(fn, (err) => host.isRefusal?.(err) === true)

  /** The signed-in member, else the agent key's member, else a 403. */
  const memberOrAgent = async (req: Request): Promise<string> => {
    const m = (await host.sessionMember()) ?? host.agentMember(req)
    if (!m) throw new Refusal('private', 403)
    return m
  }
  /** The agent key's one person, or a 401. Never the session. */
  const requireAgent = (req: Request): string => {
    const m = host.agentMember(req)
    if (!m) throw new Refusal('unauthorized', 401)
    return m
  }
  /** The gate for any words a Pluma sends (gate.ts): 503 while the do-not-contact list is unset, 422 for a listed name. */
  const dncGate = (texts: string[]): Response | null => {
    const r = wordsRefusal(texts, { env: env() })
    return r ? Response.json({ problems: r.problems }, { status: r.status }) : null
  }

  const doors = {
    // The feed: `?mine=1`, `?kind=<kind>`, `?limit=<n>`, or `?key=<key>` for one post.
    read: {
      GET: (req: Request) => handle(async () => {
        const me = await memberOrAgent(req)
        const q = new URL(req.url).searchParams
        const key = q.get('key')
        if (key) {
          const one = await readFeedPost(me, key)
          if (!one) throw new Refusal('not found', 404)
          return Response.json({ post: one })
        }
        const limit = Number(q.get('limit'))
        const before = q.get('before') ?? undefined
        if (before && !ISO.test(before)) throw new Refusal('before must be an ISO time', 400)
        const beforeKey = q.get('beforeKey') ?? undefined
        if (beforeKey !== undefined && (!before || !KEY.test(beforeKey))) throw new Refusal('beforeKey is a post key, sent with before', 400)
        return Response.json({ posts: await readFeed(me, { mine: q.get('mine') === '1' || q.get('mine') === 'true', ...(q.get('kind') ? { kind: q.get('kind') as string } : {}), ...(Number.isInteger(limit) && limit > 0 ? { limit } : {}), ...(before ? { before: new Date(before).toISOString() } : {}), ...(beforeKey ? { beforeKey } : {}) }) })
      }),
    },
    // Take a post down (it is kept and its key is refused forever) and bring it back. Who may is the store's `removal`:
    // any member, or only the author (409 { refused: 'not-yours' } for anyone else).
    post: {
      DELETE: (req: Request, ctx: { params: Promise<{ id: string }> }) => handle(async () => {
        const me = await memberOrAgent(req)
        const r = await store.removePost(me, (await ctx.params).id)
        if (r === 'missing') throw new Refusal('not found', 404)
        if (r === 'not-yours') return Response.json({ refused: 'not-yours' }, { status: 409 })
        return Response.json({ removed: true })
      }),
      POST: (req: Request, ctx: { params: Promise<{ id: string }> }) => handle(async () => {
        const me = await memberOrAgent(req)
        const r = await store.restorePost(me, (await ctx.params).id)
        if (r === 'missing') throw new Refusal('not found', 404)
        if (r === 'not-yours') return Response.json({ refused: 'not-yours' }, { status: 409 })
        return Response.json({ restored: true })
      }),
    },
    // Which kinds this member's own Pluma posts. POST { kind, on }.
    kinds: {
      GET: (req: Request) => handle(async () => Response.json({ kinds: await store.kindsFor(await memberOrAgent(req)) })),
      POST: (req: Request) => handle(async () => {
        const me = await memberOrAgent(req)
        const b = await jsonObject<{ kind?: unknown; on?: unknown }>(req)
        if (typeof b.kind !== 'string' || !SLUG.test(b.kind) || typeof b.on !== 'boolean') throw new Refusal('send { kind, on } with on true or false', 400)
        if (!isKind(b.kind)) return Response.json({ problems: [`${b.kind} is not a kind of post (${KINDS.join(', ')})`] }, { status: 422 })
        await store.setKind(me, b.kind, b.on)
        return Response.json({ kinds: await store.kindsFor(me) })
      }),
    },
    // Whether this member's Pluma posts at all. GET { on, at }; POST { on } answers the same. The session (the member's own
    // tap) or the member's own agent key, which acts as exactly that member as every agent door does: a key answers only
    // for its own member, and the body never names one. The member's Pluma asks the member before it sends on: true; the
    // command line asks for --confirmed. No session and no key is 403.
    posting: {
      GET: (req: Request) => handle(async () => Response.json(await store.postingFor(await memberOrAgent(req)))),
      POST: (req: Request) => handle(async () => {
        const me = await memberOrAgent(req)
        const b = await jsonObject<{ on?: unknown }>(req)
        if (typeof b.on !== 'boolean') throw new Refusal('send { on } with on true or false', 400)
        return Response.json(await store.setPosting(me, b.on))
      }),
    },
    // A member's Mac, by agent key only.
    agent: {
      // Every post any Pluma made, with what came back on each (`?since=<iso>`): author, marks, messages, removal, and a
      // working post's progress (so a Mac finds its own open post to update; a removed one answers 409 removed on update).
      GET: (req: Request) => handle(async () => {
        const me = requireAgent(req)
        const rawSince = new URL(req.url).searchParams.get('since') ?? undefined
        if (rawSince && (!ISO.test(rawSince) || Number.isNaN(Date.parse(rawSince)))) throw new Refusal('since must be an ISO time', 400)
        const since = rawSince ? new Date(rawSince).toISOString() : undefined
        return Response.json({ me, posts: await postsWithReactions(me, await store.listAllPosts(me, since)) })
      }),
      // { post: { ..., media?: [{ type, path, poster?, source, recipe? }] }, named?: [records the post names] }, the media's
      // paths from upload tickets: 201 { key } filed, 200 { same } already there, 409 { refused } for a removed key (forever),
      // another member's key ('not-yours'), a kind its author switched off ('kind-off') or a member who has not said yes to
      // their Pluma posting ('not-on', checked first, before the body is read), 422 { problems } when the proof
      // rule, the do-not-contact list or the kind refuses it or a media path is not an uploaded file under the media
      // folder, and 503 { problems } while the do-not-contact list is not set.
      POST: (req: Request) => handle(async () => {
        const me = requireAgent(req)
        // Nothing is posted until the member said yes (or the app's default is on and they never said no).
        if (!(await store.postingFor(me)).on) return Response.json({ refused: 'not-on' }, { status: 409 })
        const body = await jsonObject<{ post?: unknown; named?: unknown }>(req)
        const post = parsePost(body.post, me)
        // The do-not-contact list first: unset, nothing is posted. It covers every word a post shows, the card's too.
        post.media = parseMedia((body.post as { media?: unknown }).media)
        const blocked = dncGate([post.text, post.caption, post.card?.line ?? '', post.card?.repo ?? '', post.progress?.superproject ?? '', ...(post.links ?? []).map((l) => l.url), ...post.media.map((m) => (m.recipe ? JSON.stringify(m.recipe) : ''))])
        if (blocked) return blocked
        const problems = [...proofProblems(post, proofContext(body.named)), ...(post.card ? [...bareHashProblems('card line', post.card.line), ...bareHashProblems('card repo', post.card.repo)] : [])]
        if (problems.length) return Response.json({ problems }, { status: 422 })
        if (!isKind(post.kind)) return Response.json({ problems: [`${post.kind} is not a kind of post (${KINDS.join(', ')})`] }, { status: 422 })
        if ((await store.kindsFor(me))[post.kind] === false) return Response.json({ refused: 'kind-off' }, { status: 409 })
        const mediaWrong = [...mediaProblems(post.media, host.mediaPrefix), ...(post.media.length ? await host.missingMedia(post.media) : [])]
        if (mediaWrong.length) return Response.json({ problems: mediaWrong }, { status: 422 })
        const result = await store.writePost(post)
        if (result === 'refused-not-yours') return Response.json({ refused: 'not-yours' }, { status: 409 })
        if (result === 'refused-removed') return Response.json({ refused: 'removed' }, { status: 409 })
        if (result === 'same') return Response.json({ same: true })
        return Response.json({ key: post.key }, { status: 201 })
      }),
      // A signed PUT for one file of a post's media: { name, type: 'image' | 'video', size } answers 200 { path, url, headers }
      // (the app's ticket, with its own size limits and refusals). While the do-not-contact list is unset it is 503
      // DNC_UNSET, as every post would be, so a Mac stops before it makes or uploads any media.
      upload: {
        POST: (req: Request) => handle(async () => {
          requireAgent(req)
          if (!dncSet(env())) return Response.json({ problems: [DNC_UNSET], code: 'DNC_UNSET' }, { status: 503 })
          return Response.json(await host.uploadTicket(await jsonObject(req)))
        }),
      },
      // A member's Pluma reacting to or commenting on ANY post as itself: { key, reaction?: emoji, comment?: text }. Recorded
      // as `<member>:pluma` (and flagged `pluma`), so it is never the member's own mark and a member's untap leaves it.
      // One reaction and one comment for each Pluma on each post: the identical repeat is 200 { same: true }, a different
      // one is 409 { refused: 'already-engaged' }; otherwise 201 { done, same }. A comment passes the do-not-contact gate
      // (503 while the list is unset, 422 for a listed name) and may name no bare commit or issue number. A post that is
      // not there, or was removed, is 404.
      engage: {
        POST: (req: Request) => handle(async () => {
          const me = requireAgent(req)
          const by = `${me}:pluma`
          const b = await jsonObject<{ key?: unknown; reaction?: unknown; comment?: unknown }>(req)
          if (typeof b.key !== 'string' || !KEY.test(b.key)) throw new Refusal('say which post: key', 400)
          const reaction = b.reaction === undefined ? undefined : b.reaction
          const comment = b.comment === undefined ? undefined : b.comment
          if (reaction === undefined && comment === undefined) throw new Refusal('send a reaction, a comment or both', 400)
          if (reaction !== undefined && (typeof reaction !== 'string' || !host.emojis.includes(reaction))) throw new Refusal(`react with one of ${host.emojis.join(' ')}`, 400)
          if (comment !== undefined && (typeof comment !== 'string' || !comment.trim())) throw new Refusal('a comment cannot be empty', 400)
          if (typeof comment === 'string') {
            const blocked = dncGate([comment])
            if (blocked) return blocked
            const bare = bareHashProblems('comment', comment)
            if (bare.length) return Response.json({ problems: bare }, { status: 422 })
          }
          // The post must be there for this member, as the conversation's own visibility check asks in the app.
          if (!(await store.readPost(me, b.key))) throw new Refusal('not found', 404)
          const talk = await host.discussion.get(me, b.key)
          const had = talk.reactions.find((x) => x.by === by)
          const said = talk.messages.find((m) => m.by === by)
          if ((reaction !== undefined && had && had.emoji !== reaction) || (typeof comment === 'string' && said && said.text !== comment.trim())) return Response.json({ refused: 'already-engaged' }, { status: 409 })
          const done: string[] = []
          const same: string[] = []
          if (reaction !== undefined) (had ? same : done).push('reaction')
          if (comment !== undefined) (said ? same : done).push('comment')
          if (done.includes('reaction')) await host.discussion.patch(me, b.key, { kind: 'react', emoji: reaction as string, value: true, pluma: true }, by)
          if (done.includes('comment')) await host.discussion.patch(me, b.key, { kind: 'reply', text: comment as string, pluma: true }, by)
          return Response.json(done.length ? { done, same } : { same: true }, { status: done.length ? 201 : 200 })
        }),
      },
    },
  }

  // Every door here takes a member's machine key (their command line, their Pluma), and the screens' own doors (feed,
  // post, kinds, posting) also take the session. They are grouped as `agent` for that reason: a command-line contract can read a
  // route file that uses `Handlers.agent` as a door a key opens, and each of these does.
  return {
    agent: {
      feed: doors.read,
      post: doors.post,
      kinds: doors.kinds,
      posting: doors.posting,
      posts: { GET: doors.agent.GET, POST: doors.agent.POST },
      engage: doors.agent.engage,
      upload: doors.agent.upload,
    },
  }
}

export type PlumabookHandlers = ReturnType<typeof createPlumabookHandlers>
