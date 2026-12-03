import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { createFirebase as fakeFirebase } from '@supersuit/firestore-double'
import { dncHash } from '../src/dnc'
import { wordsRefusal } from '../src/gate'
import { createPlumabookHandlers, createPlumabookStore, handle, Refusal, type HandlerHost } from '../src/server'
import { parsePost } from '../src/server/handlers'
import type { Media } from '../src/types'

// Ported from the posts route test of the app this module was moved from (2026-12-01). The doors are built here
// from createPlumabookHandlers over a host that does what that app does: its agent keys (sha256 of each
// key in EXAMPLE_AGENT_KEYS), its session, its discussion store, its upload tickets and its bucket. Every `it` and
// every expected status is the origin's; the three tests at the end that read app-only code (the discussion rules
// and the agent verbs) are restated against what the module owns of them, and say so.

let fb = fakeFirebase()
let who: string | null = null

const PREFIX = 'continents/sample/plumabook/'
const DISCUSSIONS = 'example_plumabook_discussions'
type Mark = { by: string; emoji: string; at: string; pluma?: true }
type Message = { by: string; text: string; at: string; pluma?: true; reactions: Mark[] }
type Talk = { messages: Message[]; reactions: Mark[]; lastBy: string | null; updatedAt: string }

// The app's agent keys: EXAMPLE_AGENT_KEYS is `member:sha256hex,...`, read on every request.
function agentMember(req: Request): string | null {
  const m = /^Bearer\s+(\S+)$/i.exec(req.headers.get('authorization') ?? '')
  if (!m) return null
  const presented = createHash('sha256').update(m[1]).digest()
  let found: string | null = null
  for (const entry of (process.env.EXAMPLE_AGENT_KEYS ?? '').split(',')) {
    const [member, digest] = entry.split(':')
    if (member && /^[0-9a-f]{64}$/.test(digest ?? '') && timingSafeEqual(presented, Buffer.from(digest, 'hex'))) found = member
  }
  return found
}

// The app's discussion store, in brief: one record per post, a mark per person and emoji, a message appended.
const talkRef = (key: string) => fb.db.collection(DISCUSSIONS).doc(key)
async function readTalk(key: string): Promise<Talk> {
  const got = await talkRef(key).get()
  const d = (got.exists ? got.data() : {}) as Partial<Talk>
  return { messages: d.messages ?? [], reactions: d.reactions ?? [], lastBy: d.lastBy ?? null, updatedAt: d.updatedAt ?? new Date(0).toISOString() }
}
async function patchTalk(me: string, key: string, patch: { kind: 'react'; emoji: string; value: boolean; pluma?: boolean } | { kind: 'reply'; text: string; pluma?: boolean }, by: string = me) {
  const d = await readTalk(key)
  const at = new Date().toISOString()
  if (patch.kind === 'reply') d.messages.push({ by, text: patch.text.trim(), at, ...(patch.pluma ? { pluma: true as const } : {}), reactions: [] })
  else if (patch.value) { if (!d.reactions.some((r) => r.by === by && r.emoji === patch.emoji)) d.reactions = [...d.reactions.filter((r) => r.by !== by), { by, emoji: patch.emoji, at, ...(patch.pluma ? { pluma: true as const } : {}) }] }
  else d.reactions = d.reactions.filter((r) => !(r.by === by && r.emoji === patch.emoji))
  await talkRef(key).set({ ...d, lastBy: patch.kind === 'reply' ? by : d.lastBy, updatedAt: at })
  return d
}

// The app's upload tickets and bucket check (its media module), over the double's files.
const TYPES: Record<string, { type: 'image' | 'video'; contentType: string }> = {
  jpg: { type: 'image', contentType: 'image/jpeg' }, jpeg: { type: 'image', contentType: 'image/jpeg' }, png: { type: 'image', contentType: 'image/png' }, webp: { type: 'image', contentType: 'image/webp' },
  mp4: { type: 'video', contentType: 'video/mp4' }, mov: { type: 'video', contentType: 'video/quicktime' }, webm: { type: 'video', contentType: 'video/webm' },
}
async function uploadTicket(input: { name?: unknown; type?: unknown; size?: unknown }) {
  if (typeof input.name !== 'string' || !/^[^/\\\0]{1,100}$/.test(input.name)) throw new Refusal('name is the file\'s name, at most 100 characters', 400)
  if (input.type !== 'image' && input.type !== 'video') throw new Refusal('type is image or video', 400)
  if (!Number.isInteger(input.size) || (input.size as number) < 1) throw new Refusal('size is the file\'s size in bytes', 400)
  const kind = TYPES[(/\.([A-Za-z0-9]+)$/.exec(input.name)?.[1] ?? '').toLowerCase()]
  if (!kind || kind.type !== input.type) throw new Refusal(`${input.name} is not the right kind of file`, 400)
  const cap = (input.type === 'image' ? 20 : 200) * 1024 * 1024
  if ((input.size as number) > cap) throw new Refusal(`a ${input.type} is at most ${cap / 1024 / 1024} MB`, 413)
  const path = `${PREFIX}${randomBytes(9).toString('base64url')}/${input.name.replace(/[^\w.-]/g, '_')}`
  return { path, url: `https://up.example/${path}`, headers: { 'Content-Type': kind.contentType } }
}
const missingMedia = async (media: Media[]) => media.flatMap((m) => [m.path, ...(m.poster ? [m.poster] : [])]).filter((p) => !fb.files.has(p)).map((p) => `${p} was not uploaded`)

const store = () => createPlumabookStore({
  db: () => fb.db as never, collections: { posts: 'example_plumabook', kinds: 'example_plumabook_kinds', posting: 'example_plumabook_posting' },
  isMember: (k) => k === 'ada' || k === 'bo', removal: 'any-member', postingDefault: true,
})
const host = (): HandlerHost => ({
  store: store(),
  sessionMember: async () => who,
  agentMember,
  discussion: { get: (_me, key) => readTalk(key), patch: patchTalk },
  signedUrl: async (p) => `https://signed.example/${p}`,
  uploadTicket,
  missingMedia,
  mediaPrefix: PREFIX,
  emojis: ['❤️', '😂', '🥹', '😮', '🔥', '🙏'],
})
// The app's route files, each one line: `export const { GET, POST } = plumabookHandlers.agent.<door>`.
const doors = () => createPlumabookHandlers(host()).agent
const agent = { GET: (r: Request) => doors().posts.GET(r), POST: (r: Request) => doors().posts.POST(r) }
const engage = { POST: (r: Request) => doors().engage.POST(r) }
const upload = { POST: (r: Request) => doors().upload.POST(r) }
const posts = { DELETE: (r: Request, c: { params: Promise<{ id: string }> }) => doors().post.DELETE(r, c), POST: (r: Request, c: { params: Promise<{ id: string }> }) => doors().post.POST(r, c) }
const kinds = { GET: (r: Request) => doors().kinds.GET(r), POST: (r: Request) => doors().kinds.POST(r) }
const feed = { GET: (r: Request) => doors().feed.GET(r) }

const key = 'k'.repeat(43)
const otherKey = 'j'.repeat(43)
const bearer = (k = key) => ({ authorization: `Bearer ${k}`, 'content-type': 'application/json' })
const url = 'https://app.example.com/api/plumabook/agent/posts'
const proof = { url: 'https://github.com/Acme/widgets/commit/a6938303d', repo: 'widgets', ref: 'a6938303d' }
const allLinked = (text: string) => [{ start: 0, end: text.length, url: proof.url }]
const body = (over: { text?: string } & Record<string, unknown> = {}) => {
  const text = over.text ?? 'just landed: the gate'
  return { post: { key: 'p1', kind: 'shipped', at: '2000-01-02T10:00:00.000Z', text, links: allLinked(text), caption: '', proofs: [proof], repos: ['widgets'], ...over } }
}
const POST = (b: unknown, h: Record<string, string> = bearer()) => agent.POST(new Request(url, { method: 'POST', headers: h, body: JSON.stringify(b) }))
const ctx = (k: string) => ({ params: Promise.resolve({ id: k }) })

beforeEach(() => {
  fb = fakeFirebase(); who = null
  vi.stubEnv('PLUMABOOK_DNC_HASHES', [dncHash('zed quill'), dncHash('mara')].join(','))
  vi.stubEnv('EXAMPLE_AGENT_KEYS', `ada:${createHash('sha256').update(key).digest('hex')},bo:${createHash('sha256').update(otherKey).digest('hex')}`)
})
afterEach(() => vi.unstubAllEnvs())

describe('POST the agent door', () => {
  it('refuses a stranger and stores nothing', async () => {
    expect((await POST(body(), { 'content-type': 'application/json' })).status).toBe(401)
    expect(fb.docs.size).toBe(0)
  })
  it('files a post (201), says same on a repeat (200), and the author is the key\'s member, never the body\'s', async () => {
    const res = await POST({ post: { ...body().post, author: 'bo' } })
    expect(res.status).toBe(201)
    expect(await res.json()).toEqual({ key: 'p1' })
    expect([...fb.docs.values()][0]).toMatchObject({ author: 'ada', key: 'p1' })
    const again = await POST({ post: { ...body().post, author: 'bo' } })
    expect(again.status).toBe(200)
    expect(await again.json()).toEqual({ same: true })
  })
  it('a post the proof rule refuses is 422 with the problems, and nothing is stored', async () => {
    const res = await POST(body({ text: 'fixed in a6938303d', links: [{ start: 0, end: 5, url: proof.url }] }))
    expect(res.status).toBe(422)
    expect((await res.json()).problems[0]).toMatch(/a6938303d/)
    const moving = await POST(body({ proofs: [{ ...proof, url: 'https://github.com/Acme/widgets/blob/main/README.md' }] }))
    expect(moving.status).toBe(422)
    expect(fb.docs.size).toBe(0)
  })
  it('a record the Pluma says it named must sit inside a link to its proof', async () => {
    expect((await POST({ ...body({ text: 'the red-team skill landed', links: [{ start: 0, end: 3, url: proof.url }] }), named: ['red-team'] })).status).toBe(422)
  })
  it('with the do-not-contact list unset or empty, EVERY post is refused with 503 and nothing is stored', async () => {
    for (const v of [undefined, '', ' , ']) {
      if (v === undefined) vi.stubEnv('PLUMABOOK_DNC_HASHES', ''); else vi.stubEnv('PLUMABOOK_DNC_HASHES', v)
      const res = await POST(body())
      expect(res.status).toBe(503)
      expect(await res.json()).toEqual({ problems: ['the do-not-contact list is not set, so nothing is posted'] })
    }
    expect(fb.docs.size).toBe(0)
  })
  it('a two-word listed name in the text, the caption or a card refuses with 422; a single listed word refuses; a clean post passes', async () => {
    expect((await POST(body({ text: 'we met Zed Quill today' }))).status).toBe(422)
    expect((await POST(body({ caption: 'zed  QUILL' }))).status).toBe(422)
    expect((await POST(body({ text: 'thanks, Mara!' }))).status).toBe(422)
    expect((await POST(body({ card: { repo: 'widgets', line: 'for zed quill', files: 1, added: 1, removed: 0 } }))).status).toBe(422)
    expect(fb.docs.size).toBe(0)
    expect((await POST(body({ card: { repo: 'widgets', line: 'gate for live stages', files: 1, added: 1, removed: 0 } }))).status).toBe(201)
  })
  it('a listed name hidden in a picture\'s recipe is refused too', async () => {
    const tk = await (await up({ name: 'a.png', type: 'image', size: 5 })).json()
    fb.files.set(tk.path, { bytes: Buffer.from('x') })
    const media = (recipe: object) => [{ type: 'image', path: tk.path, source: 'local-model', recipe }]
    const res = await POST(body({ media: media({ model: 'flux2-klein-4b', prompt: 'a portrait of Zed-Quill' }) }))
    expect(res.status).toBe(422)
    expect((await res.json()).problems).toEqual(['names a do-not-contact person'])
    expect((await POST(body({ media: media({ model: 'flux2-klein-4b', prompt: 'an open door at night' }) }))).status).toBe(201)
  })
  it('a card naming a bare commit or issue number is refused', async () => {
    const res = await POST(body({ card: { repo: 'widgets', line: 'fixed in a6938303d', files: 1, added: 1, removed: 0 } }))
    expect(res.status).toBe(422)
    expect((await res.json()).problems[0]).toMatch(/a6938303d/)
  })
  it('one founder cannot overwrite the other\'s post: 409 not-yours, and the post is unchanged; the author may update their own', async () => {
    await agent.POST(new Request(url, { method: 'POST', headers: bearer(otherKey), body: JSON.stringify(body({ text: 'bo wrote this' })) }))
    const res = await POST(body({ text: 'ada overwrites' }))
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ refused: 'not-yours' })
    expect([...fb.docs.values()][0]).toMatchObject({ author: 'bo', text: 'bo wrote this' })
    const mine = await agent.POST(new Request(url, { method: 'POST', headers: bearer(otherKey), body: JSON.stringify(body({ text: 'bo edits' })) }))
    expect(mine.status).toBe(201)
  })
  it('stores the time as UTC ISO', async () => {
    await POST(body({ at: '2000-01-02T05:00:00-05:00' }))
    expect([...fb.docs.values()][0]).toMatchObject({ at: '2000-01-02T10:00:00.000Z' })
  })
  it('refuses a kind that is not a known kind (422) and one its author switched off (409 kind-off)', async () => {
    expect((await POST(body({ kind: 'gossip' }))).status).toBe(422)
    expect((await POST(body({ kind: 'note', text: 'i stopped posting dream because nobody reacted for two weeks' }))).status).toBe(201)
    await kinds.POST(new Request('https://app.example.com/api/plumabook/kinds', { method: 'POST', headers: bearer(), body: JSON.stringify({ kind: 'shipped', on: false }) }))
    const off = await POST(body({ key: 'p2' }))
    expect(off.status).toBe(409)
    expect(await off.json()).toEqual({ refused: 'kind-off' })
    expect((await agent.POST(new Request(url, { method: 'POST', headers: bearer(otherKey), body: JSON.stringify(body({ key: 'p3' })) }))).status).toBe(201)
  })
  it('a removed key is 409 forever', async () => {
    await POST(body())
    who = 'bo'
    expect((await posts.DELETE(new Request('https://app.example.com/api/plumabook/posts/p1', { method: 'DELETE' }), ctx('p1'))).status).toBe(200)
    const res = await POST(body({ text: 'changed words' }))
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ refused: 'removed' })
  })
  const up = (b: unknown, h: Record<string, string> = bearer()) => upload.POST(new Request('https://app.example.com/api/plumabook/agent/upload', { method: 'POST', headers: h, body: JSON.stringify(b) }))
  it('hands out a signed PUT for a picture or a clip under the plumabook folder, and refuses a stranger, a mismatch and a file too large', async () => {
    expect((await up({ name: 'a.png', type: 'image', size: 10 }, { 'content-type': 'application/json' })).status).toBe(401)
    const ok = await up({ name: 'a.png', type: 'image', size: 10 })
    expect(ok.status).toBe(200)
    const t = await ok.json()
    expect(t.path).toMatch(/plumabook\/[\w-]+\/a\.png$/)
    expect(t.url).toMatch(/^https?:/)
    expect(t.headers['Content-Type']).toBe('image/png')
    expect((await up({ name: 'c.mp4', type: 'video', size: 150 * 1024 * 1024 })).status).toBe(200)
    expect((await up({ name: 'a.png', type: 'image', size: 21 * 1024 * 1024 })).status).toBe(413)
    expect((await up({ name: 'c.mp4', type: 'video', size: 201 * 1024 * 1024 })).status).toBe(413)
    expect((await up({ name: 'a.png', type: 'video', size: 10 })).status).toBe(400)
    expect((await up({ name: 'a.exe', type: 'image', size: 10 })).status).toBe(400)
    expect((await up({ name: '../a.png', type: 'image', size: 10 })).status).toBe(400)
    expect((await up({ name: 'a.png', type: 'image' })).status).toBe(400)
  })
  it('with the do-not-contact list unset, the upload ticket is a 503 too, so a Mac makes no media for a post that cannot go', async () => {
    vi.stubEnv('PLUMABOOK_DNC_HASHES', '')
    const res = await up({ name: 'a.png', type: 'image', size: 10 })
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ problems: ['the do-not-contact list is not set, so nothing is posted'], code: 'DNC_UNSET' })
  })
  it('an ask is a kind of post', async () => {
    expect((await POST(body({ kind: 'ask', text: 'what does he think about the gate' }))).status).toBe(201)
  })
  it('files a post whose media are uploaded paths (images and a clip with its poster), keeping order, source and recipe', async () => {
    const put = async (name: string, type: string) => { const t = await (await up({ name, type, size: 5 })).json(); fb.files.set(t.path, { bytes: Buffer.from('x') }); return t.path as string }
    const [a, c, cp] = [await put('a.png', 'image'), await put('c.mp4', 'video'), await put('c.png', 'image')]
    const media = [{ type: 'image', path: a, source: 'local-model', recipe: { model: 'flux2-klein-4b' } }, { type: 'video', path: c, poster: cp, source: 'recorded' }]
    expect((await POST(body({ media }))).status).toBe(201)
    const stored = [...fb.docs.values()][0] as { media: { type: string; path: string; poster?: string; source: string; recipe?: object }[] }
    expect(stored.media).toEqual(media)
    expect((await POST(body({ media }))).status).toBe(200)
  })
  it('refuses media outside the plumabook folder or never uploaded with 422 and its problems, a malformed list with 400, and stores nothing', async () => {
    const out = await POST(body({ media: [{ type: 'image', path: 'continents/x/receipts/secret.jpg', source: 'committed' }] }))
    expect(out.status).toBe(422)
    expect((await out.json()).problems[0]).toMatch(/not under/)
    const t = await (await up({ name: 'a.png', type: 'image', size: 5 })).json()
    const missing = await POST(body({ media: [{ type: 'image', path: t.path, source: 'committed' }] }))
    expect(missing.status).toBe(422)
    expect((await missing.json()).problems[0]).toMatch(/was not uploaded/)
    expect((await POST(body({ media: [{ type: 'gif', path: t.path }] }))).status).toBe(400)
    expect((await POST(body({ media: Array.from({ length: 11 }, () => ({ type: 'image', path: t.path, source: 'committed' })) }))).status).toBe(400)
    expect(fb.docs.size).toBe(0)
  })
  it('refuses a malformed post with a 400', async () => {
    expect((await POST(body({ key: 'bad key!' }))).status).toBe(400)
    expect((await POST(body({ kind: 'Bad' }))).status).toBe(400)
    expect((await POST(body({ at: 'yesterday' }))).status).toBe(400)
  })
})

describe('GET the agent door', () => {
  it('answers every post since a time, both founders\', with marks, messages and removal', async () => {
    await POST(body())
    await agent.POST(new Request(url, { method: 'POST', headers: bearer(otherKey), body: JSON.stringify(body({ key: 'p2', at: '2000-01-03T10:00:00.000Z', text: 'b\'s post' })) }))
    fb.docs.set('example_plumabook_discussions/p2', { messages: [{ by: 'ada', text: 'pluma, ask him', at: '2000-01-03T11:00:00.000Z', reactions: [] }], reactions: [{ by: 'ada', emoji: '🔥', at: 'x' }], lastBy: 'ada', updatedAt: 'x' })
    const res = await agent.GET(new Request(`${url}?since=2000-01-02T00:00:00.000Z`, { headers: bearer() }))
    const out = await res.json()
    expect(out.posts.map((p: { key: string; author: string }) => [p.key, p.author])).toEqual([['p2', 'bo'], ['p1', 'ada']])
    expect(out.posts.map((p: { own: boolean }) => p.own)).toEqual([false, true])
    expect(out.posts[0]).toMatchObject({ kind: 'shipped', removed: false, messages: [{ by: 'ada', text: 'pluma, ask him' }], reactions: [{ emoji: '🔥' }] })
    expect((await agent.GET(new Request(url))).status).toBe(401)
  })
})

describe('the screens\' doors take the session or a machine\'s key', () => {
  it('the feed and one post', async () => {
    await POST(body())
    expect((await feed.GET(new Request('https://app.example.com/api/plumabook'))).status).toBe(403)
    const mine = await (await feed.GET(new Request('https://app.example.com/api/plumabook?mine=1', { headers: bearer() }))).json()
    expect(mine.posts.map((p: { post: { key: string } }) => p.post.key)).toEqual(['p1'])
    const none = await (await feed.GET(new Request('https://app.example.com/api/plumabook?mine=1', { headers: bearer(otherKey) }))).json()
    expect(none.posts).toEqual([])
    const one = await (await feed.GET(new Request('https://app.example.com/api/plumabook?key=p1', { headers: bearer() }))).json()
    expect(one.post.post.key).toBe('p1')
    expect((await feed.GET(new Request('https://app.example.com/api/plumabook?key=nope', { headers: bearer() }))).status).toBe(404)
  })
  it('the feed pages by `before` and caps `limit` at 200', async () => {
    for (const [k, at] of [['a', '2000-01-01T00:00:00.000Z'], ['b', '2000-01-02T00:00:00.000Z'], ['c', '2000-01-03T00:00:00.000Z']]) await POST(body({ key: k, at }))
    const get = async (q: string) => (await (await feed.GET(new Request(`https://app.example.com/api/plumabook?${q}`, { headers: bearer() }))).json()).posts.map((p: { post: { key: string } }) => p.post.key)
    expect(await get('limit=2')).toEqual(['c', 'b'])
    expect(await get('limit=2&before=2000-01-02T00:00:00.000Z')).toEqual(['a'])
    expect((await feed.GET(new Request('https://app.example.com/api/plumabook?before=yesterday', { headers: bearer() }))).status).toBe(400)
    expect(await get('limit=100000')).toEqual(['c', 'b', 'a'])
  })
  it('pages by the pair (at, key): posts sharing an `at` are never skipped', async () => {
    for (const k of ['a', 'b', 'c', 'd']) await POST(body({ key: k, at: '2000-01-02T00:00:00.000Z' }))
    const get = async (q: string) => (await (await feed.GET(new Request(`https://app.example.com/api/plumabook?${q}`, { headers: bearer() }))).json()).posts.map((p: { post: { key: string } }) => p.post.key)
    expect(await get('limit=2')).toEqual(['d', 'c'])
    expect(await get('limit=2&before=2000-01-02T00:00:00.000Z&beforeKey=c')).toEqual(['b', 'a'])
    expect(await get('limit=2&before=2000-01-02T00:00:00.000Z')).toEqual([])
    expect((await feed.GET(new Request('https://app.example.com/api/plumabook?before=2000-01-02T00:00:00.000Z&beforeKey=bad key!', { headers: bearer() }))).status).toBe(400)
  })
  it('`since` is read as a time and normalized to UTC like `at`', async () => {
    await POST(body({ at: '2000-01-02T10:00:00.000Z' }))
    const q = (since: string) => agent.GET(new Request(`${url}?since=${encodeURIComponent(since)}`, { headers: bearer() }))
    expect((await (await q('2000-01-02T05:00:00-05:00')).json()).posts).toHaveLength(1)
    expect((await (await q('2000-01-02T05:00:01-05:00')).json()).posts).toHaveLength(0)
    expect((await q('yesterday')).status).toBe(400)
  })
  it('remove and restore, by key or session; a stranger is 403', async () => {
    await POST(body())
    const del = (h?: Record<string, string>) => posts.DELETE(new Request('https://app.example.com/api/plumabook/posts/p1', { method: 'DELETE', headers: h }), ctx('p1'))
    expect((await del()).status).toBe(403)
    expect((await del(bearer(otherKey))).status).toBe(200)
    expect((await feed.GET(new Request('https://app.example.com/api/plumabook?key=p1', { headers: bearer() }))).status).toBe(404)
    expect((await posts.POST(new Request('https://app.example.com/api/plumabook/posts/p1', { method: 'POST', headers: bearer() }), ctx('p1'))).status).toBe(200)
    expect((await feed.GET(new Request('https://app.example.com/api/plumabook?key=p1', { headers: bearer() }))).status).toBe(200)
  })
  it('kinds: GET answers { kinds } for the session or the key; POST { kind, on } switches one for that founder only', async () => {
    const get = async (h?: Record<string, string>) => (await kinds.GET(new Request('https://app.example.com/api/plumabook/kinds', { headers: h }))).json()
    expect((await kinds.GET(new Request('https://app.example.com/api/plumabook/kinds'))).status).toBe(403)
    expect((await get(bearer())).kinds.dream).toBe(true)
    const set = await kinds.POST(new Request('https://app.example.com/api/plumabook/kinds', { method: 'POST', headers: bearer(), body: JSON.stringify({ kind: 'dream', on: false }) }))
    expect((await set.json()).kinds.dream).toBe(false)
    expect((await get(bearer())).kinds.dream).toBe(false)
    expect((await get(bearer(otherKey))).kinds.dream).toBe(true)
    who = 'bo'
    expect((await get()).kinds.dream).toBe(true)
    expect((await kinds.POST(new Request('https://app.example.com/api/plumabook/kinds', { method: 'POST', headers: bearer(), body: JSON.stringify({ kind: 'dream' }) }))).status).toBe(400)
    expect((await kinds.POST(new Request('https://app.example.com/api/plumabook/kinds', { method: 'POST', headers: bearer(), body: JSON.stringify({ kind: 'gossip', on: false }) }))).status).toBe(422)
  })
})

describe('a Pluma engages with any post as itself', () => {
  const eng = (b: unknown, h: Record<string, string> = bearer()) => engage.POST(new Request('https://app.example.com/api/plumabook/agent/engage', { method: 'POST', headers: h, body: JSON.stringify(b) }))
  const talk = () => fb.docs.get('example_plumabook_discussions/p1') as { reactions: { by: string; emoji: string; pluma?: boolean }[]; messages: { by: string; text: string; pluma?: boolean }[] }
  beforeEach(async () => { await agent.POST(new Request(url, { method: 'POST', headers: bearer(otherKey), body: JSON.stringify(body()) })) })

  it('refuses a stranger, an unknown post and an empty ask', async () => {
    expect((await eng({ key: 'p1', reaction: '🔥' }, { 'content-type': 'application/json' })).status).toBe(401)
    expect((await eng({ key: 'nope', reaction: '🔥' })).status).toBe(404)
    expect((await eng({ key: 'p1' })).status).toBe(400)
    expect((await eng({ key: 'p1', reaction: 'x' })).status).toBe(400)
    expect((await eng({ key: 'p1', comment: '  ' })).status).toBe(400)
  })
  it('stores the mark and the message as the Pluma\'s own (by "<member>:pluma", flagged pluma) on the other founder\'s post', async () => {
    const res = await eng({ key: 'p1', reaction: '🔥', comment: 'pluma here: love this' })
    expect(res.status).toBe(201)
    expect(await res.json()).toEqual({ done: ['reaction', 'comment'], same: [] })
    expect(talk().reactions).toMatchObject([{ by: 'ada:pluma', emoji: '🔥', pluma: true }])
    expect(talk().messages).toMatchObject([{ by: 'ada:pluma', text: 'pluma here: love this', pluma: true }])
  })
  it('the identical reaction or comment again is 200 same; a DIFFERENT one by the same Pluma is 409 already-engaged and changes nothing', async () => {
    await eng({ key: 'p1', reaction: '🔥', comment: 'pluma here: love this' })
    const same = await eng({ key: 'p1', reaction: '🔥', comment: 'pluma here: love this' })
    expect(same.status).toBe(200)
    expect(await same.json()).toEqual({ same: true })
    const other = await eng({ key: 'p1', reaction: '❤️' })
    expect(other.status).toBe(409)
    expect(await other.json()).toEqual({ refused: 'already-engaged' })
    expect((await eng({ key: 'p1', comment: 'a different comment' })).status).toBe(409)
    expect((await eng({ key: 'p1', reaction: '🔥', comment: 'a different comment' })).status).toBe(409)
    expect(talk().reactions).toHaveLength(1)
    expect(talk().messages).toHaveLength(1)
  })
  it('a founder\'s own mark and their Pluma\'s are two marks; the founder untapping leaves the Pluma\'s', async () => {
    fb.docs.set('example_plumabook_discussions/p1', { messages: [], reactions: [{ by: 'ada', emoji: '😮', at: 'x' }], lastBy: null, updatedAt: 'x' })
    expect((await eng({ key: 'p1', reaction: '😮' })).status).toBe(201)
    expect(talk().reactions.map((r) => r.by)).toEqual(['ada', 'ada:pluma'])
    // The founder's own untap goes through the app's discussion store; here, the host's.
    await host().discussion.patch('ada', 'p1', { kind: 'react', emoji: '😮', value: false })
    expect(talk().reactions).toMatchObject([{ by: 'ada:pluma', emoji: '😮', pluma: true }])
  })
  it('a comment is checked like a post: a listed name or a bare hash refuses; with the list unset the comment is a 503 (a reaction still lands)', async () => {
    expect((await eng({ key: 'p1', comment: 'ask Zed Quill about it' })).status).toBe(422)
    const hash = await eng({ key: 'p1', comment: 'see a6938303d' })
    expect(hash.status).toBe(422)
    expect(talk()?.messages ?? []).toHaveLength(0)
    vi.stubEnv('PLUMABOOK_DNC_HASHES', '')
    const off = await eng({ key: 'p1', comment: 'fine words' })
    expect(off.status).toBe(503)
    expect((await off.json()).problems[0]).toMatch(/do-not-contact list is not set/)
    expect((await eng({ key: 'p1', reaction: '🔥' })).status).toBe(201)
  })
  it('a founder\'s tap or message from the phone can never carry the pluma flag', async () => {
    // The phone's own discussion door and its rules are the app's, and the app keeps that test. What
    // the module owns: the only door that sets `pluma` takes a machine key, never the session, so the phone cannot reach it.
    who = 'ada'
    expect((await eng({ key: 'p1', reaction: '🔥' }, { 'content-type': 'application/json' })).status).toBe(401)
    expect(talk()?.reactions ?? []).toHaveLength(0)
  })
})

describe('the agent verbs that write words as a founder pass the same gate', () => {
  // The verb itself (plumabook.reply) is the app's: it calls wordsRefusal(texts, { bare: 'comment' }) and throws a Refusal
  // with its status. These two keep the origin's expectations against the parts the module owns: the gate and handle().
  const run = async (text: string) => {
    const refused = wordsRefusal([text], { bare: 'comment' })
    if (refused) throw new Refusal(refused.problems.join('; '), refused.status)
    return host().discussion.patch('ada', 'p1', { kind: 'reply', text }).then(() => ({ id: 'p1' }))
  }
  beforeEach(async () => { await agent.POST(new Request(url, { method: 'POST', headers: bearer(otherKey), body: JSON.stringify(body()) })) })
  it('a reply naming a listed person or a bare hash is refused (422); with the list unset it is a 503; clean words are written', async () => {
    await expect(run('ask Zed Quill')).rejects.toMatchObject({ status: 422 })
    await expect(run('see a6938303d')).rejects.toMatchObject({ status: 422 })
    expect(fb.docs.get('example_plumabook_discussions/p1')).toBeUndefined()
    expect(await run('love this')).toMatchObject({ id: 'p1' })
    vi.stubEnv('PLUMABOOK_DNC_HASHES', '')
    await expect(run('more words')).rejects.toMatchObject({ status: 503 })
  }, 30_000)
  it('through the verb handler a reply with the list unset answers 503 with the words, not 500', async () => {
    vi.stubEnv('PLUMABOOK_DNC_HASHES', '')
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await handle(async () => { await run('fine words'); return Response.json({}) })
    expect({ status: res.status, json: await res.json() }).toEqual({ status: 503, json: { error: 'the do-not-contact list is not set, so nothing is posted' } })
    expect(spy).not.toHaveBeenCalled()
    spy.mockRestore()
  }, 30_000)
})

// New in the module: a host whose members may remove only their own posts.
describe('removal by the author only', () => {
  it('the other member taking a post down is 409 not-yours, and the post stays', async () => {
    await POST(body())
    const authorOnly = createPlumabookHandlers({ ...host(), store: createPlumabookStore({ db: () => fb.db as never, collections: { posts: 'example_plumabook', kinds: 'example_plumabook_kinds', posting: 'example_plumabook_posting' }, isMember: (k) => k === 'ada' || k === 'bo', removal: 'author', postingDefault: true }) }).agent
    const res = await authorOnly.post.DELETE(new Request('https://app.example.com/api/plumabook/posts/p1', { method: 'DELETE', headers: bearer(otherKey) }), ctx('p1'))
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ refused: 'not-yours' })
    expect((await feed.GET(new Request('https://app.example.com/api/plumabook?key=p1', { headers: bearer() }))).status).toBe(200)
    expect((await authorOnly.post.DELETE(new Request('https://app.example.com/api/plumabook/posts/p1', { method: 'DELETE', headers: bearer() }), ctx('p1'))).status).toBe(200)
  })
})

// New in 0.2.0: the working post. These posting cases run over a second handler set whose host has postingDefault: false;
// the ported cases above keep postingDefault: true.
describe('a working post (in progress)', () => {
  const quietHost = (): HandlerHost => ({ ...host(), store: createPlumabookStore({ db: () => fb.db as never, collections: { posts: 'example_plumabook', kinds: 'example_plumabook_kinds', posting: 'example_plumabook_posting' }, isMember: (k) => k === 'ada' || k === 'bo', removal: 'any-member', postingDefault: false }) })
  const quiet = () => createPlumabookHandlers(quietHost()).agent
  const QPOST = (b: unknown, h: Record<string, string> = bearer()) => quiet().posts.POST(new Request(url, { method: 'POST', headers: h, body: JSON.stringify(b) }))
  // The member said yes (0.2.1): a Pluma posts only then. Their yes is a record of its own, so these cases count posts.
  beforeEach(async () => { await quietHost().store.setPosting('ada', true) })
  const postDocs = () => [...fb.docs.entries()].filter(([k]) => k.startsWith('example_plumabook/')).map(([, v]) => v)
  const progress = { state: 'in-progress', startedAt: '2000-01-02T10:00:00.000Z', superproject: 'the-gate', session: 's1' }
  const start = { key: 'w1', kind: 'working', at: '2000-01-02T10:00:00.000Z', text: 'working on the gate', caption: '', proofs: [], repos: [], progress }

  it('a working post is filed with its progress; the author updates the same key with proof and the progress goes', async () => {
    expect((await QPOST({ post: start })).status).toBe(201)
    const done = { ...start, kind: 'shipped', text: 'the gate is live', links: allLinked('the gate is live'), proofs: [proof], repos: ['widgets'], progress: undefined }
    expect((await QPOST({ post: done })).status).toBe(201)
    const one = await (await quiet().feed.GET(new Request('https://app.example.com/api/plumabook?key=w1', { headers: bearer() }))).json()
    expect(one.post.post.kind).toBe('shipped')
    expect(one.post.post.progress).toBeUndefined()
  })
  it('the agent GET answers each post\'s progress, so a Mac can find its own open post to update', async () => {
    await QPOST({ post: start })
    const out = await (await quiet().posts.GET(new Request(url, { headers: bearer() }))).json()
    expect(out.posts[0]).toMatchObject({ key: 'w1', kind: 'working', own: true, removed: false, progress })
    await QPOST({ post: { ...start, kind: 'shipped', text: 'the gate is live', links: allLinked('the gate is live'), proofs: [proof], progress: undefined } })
    const after = await (await quiet().posts.GET(new Request(url, { headers: bearer() }))).json()
    expect(after.posts[0].progress).toBeUndefined()
  })
  it('a removed open post is never adopted for an update: 409 removed, and it stays removed and in progress', async () => {
    await QPOST({ post: start })
    expect((await quiet().post.DELETE(new Request('https://app.example.com/api/plumabook/posts/w1', { method: 'DELETE', headers: bearer(otherKey) }), ctx('w1'))).status).toBe(200)
    const res = await QPOST({ post: { ...start, kind: 'shipped', text: 'the gate is live', links: allLinked('the gate is live'), proofs: [proof], progress: undefined } })
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ refused: 'removed' })
    const out = await (await quiet().posts.GET(new Request(url, { headers: bearer() }))).json()
    expect(out.posts[0]).toMatchObject({ key: 'w1', kind: 'working', removed: true, progress })
  })
  it('a finished post with no proof is 422; a working post with a proof is 422; nothing is stored', async () => {
    const none = await QPOST({ post: { ...start, kind: 'shipped', progress: undefined } })
    expect(none.status).toBe(422)
    expect((await none.json()).problems).toContain('a finished post needs at least one proof')
    const proved = await QPOST({ post: { ...start, text: 'working on the gate', proofs: [proof] } })
    expect(proved.status).toBe(422)
    expect((await proved.json()).problems).toContain('a working post claims nothing done, so it carries no proof')
    expect(postDocs()).toHaveLength(0)
  })
  it('the do-not-contact list still covers a working post\'s words and its superproject', async () => {
    expect((await QPOST({ post: { ...start, text: 'working with Zed Quill on the gate' } })).status).toBe(422)
    expect((await QPOST({ post: { ...start, progress: { ...progress, superproject: 'mara' } } })).status).toBe(422)
    vi.stubEnv('PLUMABOOK_DNC_HASHES', '')
    expect((await QPOST({ post: start })).status).toBe(503)
    expect(postDocs()).toHaveLength(0)
  })
  it('progress is checked for shape (400), required on a working post, and refused on any other kind', async () => {
    for (const bad of [
      { ...progress, startedAt: 'yesterday' },
      { ...progress, superproject: 'has space' },
      { ...progress, superproject: '' },
      { ...progress, session: 'a'.repeat(65) },
      { ...progress, session: 's/1' },
      { ...progress, state: 'done' },
      'in-progress',
    ]) expect((await QPOST({ post: { ...start, progress: bad } })).status).toBe(400)
    expect((await QPOST({ post: { ...start, progress: undefined } })).status).toBe(400)
    const other = await QPOST({ post: { ...start, kind: 'shipped', text: 'the gate is live', links: allLinked('the gate is live'), proofs: [proof] } })
    expect(other.status).toBe(400)
    expect((await other.json()).error).toBe('progress belongs only on a working post')
    expect(postDocs()).toHaveLength(0)
  })
  it('the author rewriting a working post as working again keeps the original startedAt; the update time is `at`', async () => {
    expect((await QPOST({ post: start })).status).toBe(201)
    const later = { ...start, at: '2000-01-02T13:00:00.000Z', text: 'working on the gate. the list is done.', progress: { ...progress, startedAt: '2000-01-02T13:00:00.000Z' } }
    expect((await QPOST({ post: later })).status).toBe(201)
    expect(postDocs()[0]).toMatchObject({ at: '2000-01-02T13:00:00.000Z', text: later.text, progress: { startedAt: '2000-01-02T10:00:00.000Z' } })
    expect((await QPOST({ post: later })).status).toBe(200)
  })
  it('stores startedAt as UTC ISO', async () => {
    await QPOST({ post: { ...start, progress: { ...progress, startedAt: '2000-01-02T05:00:00-05:00' } } })
    expect(postDocs()[0]).toMatchObject({ progress: { startedAt: '2000-01-02T10:00:00.000Z' } })
  })
  it('working is a kind a member can switch off', async () => {
    await quiet().kinds.POST(new Request('https://app.example.com/api/plumabook/kinds', { method: 'POST', headers: bearer(), body: JSON.stringify({ kind: 'working', on: false }) }))
    const off = await QPOST({ post: start })
    expect(off.status).toBe(409)
    expect(await off.json()).toEqual({ refused: 'kind-off' })
  })
})

// New in 0.2.1: the member's yes. A Pluma posts only after its member said yes; these cases run over the handler set
// whose host has postingDefault: false, and the ported cases above keep postingDefault: true.
describe('the member\'s yes to posting', () => {
  const quietStore = () => createPlumabookStore({ db: () => fb.db as never, collections: { posts: 'example_plumabook', kinds: 'example_plumabook_kinds', posting: 'example_plumabook_posting' }, isMember: (k) => k === 'ada' || k === 'bo', removal: 'author', postingDefault: false })
  const handlers = createPlumabookHandlers({ ...host(), store: quietStore() }).agent
  const POST = (b: unknown, h: Record<string, string> = bearer()) => handlers.posts.POST(new Request(url, { method: 'POST', headers: h, body: JSON.stringify(b) }))
  const purl = 'https://app.example.com/api/plumabook/posting'
  const setP = (b: unknown, h: Record<string, string> = bearer()) => handlers.posting.POST(new Request(purl, { method: 'POST', headers: h, body: JSON.stringify(b) }))
  const getP = async (h: Record<string, string> = bearer()) => (await handlers.posting.GET(new Request(purl, { headers: h }))).json()

  it('a Pluma whose member has not said yes is refused, and nothing is written', async () => {
    const r = await POST(body())
    expect(r.status).toBe(409)
    expect(await r.json()).toEqual({ refused: 'not-on' })
    expect(fb.docs.size).toBe(0)
  })
  it('the member\'s own agent key switches posting on and off for that member, and a post files only while it is on', async () => {
    expect(await getP()).toEqual({ on: false, at: null })
    const on = await setP({ on: true })
    expect(on.status).toBe(200)
    expect(await on.json()).toMatchObject({ on: true })
    expect((await getP()).on).toBe(true)
    expect((await POST(body())).status).toBe(201)
    const off = await setP({ on: false })
    expect(off.status).toBe(200)
    expect((await getP()).on).toBe(false)
    expect((await POST(body({ key: 'p2' }))).status).toBe(409)
  })
  it('the signed-in member on the phone says yes the same way', async () => {
    who = 'ada'
    expect((await setP({ on: true }, { 'content-type': 'application/json' })).status).toBe(200)
    expect((await getP({})).on).toBe(true)
  })
  it('another member\'s key answers only for its own member: bo\'s yes never switches ada on', async () => {
    expect((await setP({ on: true, member: 'ada' }, bearer(otherKey))).status).toBe(200)
    expect((await getP(bearer(otherKey))).on).toBe(true)
    expect((await getP()).on).toBe(false)
    expect((await POST(body())).status).toBe(409)
  })
  it('no key and no session is refused, and nothing is kept', async () => {
    expect((await setP({ on: true }, { 'content-type': 'application/json' })).status).toBe(403)
    expect((await handlers.posting.GET(new Request(purl))).status).toBe(403)
    expect(fb.docs.size).toBe(0)
  })
  it('on must be true or false (400)', async () => {
    for (const bad of [{}, { on: 'yes' }, { on: 1 }, { on: null }]) expect((await setP(bad)).status).toBe(400)
    expect(fb.docs.size).toBe(0)
  })
})

describe('parsePost links', () => {
  it('parsePost reads links and no longer needs a proof number', () => {
    const p = parsePost({ key: 'k1', kind: 'shipped', at: '2026-12-03T10:00:00.000Z', text: 'the gate',
      proofs: [{ url: 'https://github.com/Acme/w/commit/a6938303d', repo: 'w', ref: 'a6938303d' }],
      links: [{ start: 0, end: 8, url: 'https://github.com/Acme/w/commit/a6938303d' }] }, 'ana')
    expect(p.links).toEqual([{ start: 0, end: 8, url: 'https://github.com/Acme/w/commit/a6938303d' }])
    expect(p.proofs[0].n).toBeUndefined()
  })
  it('parsePost refuses a links list that is not a list of ranges', () => {
    const base = { key: 'k1', kind: 'shipped', at: '2026-12-03T10:00:00.000Z', text: 'x', proofs: [] }
    expect(() => parsePost({ ...base, links: 'no' }, 'ana')).toThrow(/links must be a list of at most 8/)
    expect(() => parsePost({ ...base, links: [{ start: 'a', end: 1, url: 'https://x.y' }] }, 'ana')).toThrow(/link 1/)
  })
})
