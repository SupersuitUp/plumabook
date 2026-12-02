import { createFirebase as fakeFirebase } from '@supersuit/firestore-double'
import { createPlumabookStore } from '../src/server/store'
import type { Post } from '../src/types'
let fb = fakeFirebase()
const hostBase = {
  db: () => fb.db as never, collections: { posts: 'pb_posts', kinds: 'pb_kinds', posting: 'pb_posting' },
  isMember: (k: string) => k === 'ada' || k === 'bo', removal: 'any-member' as const, postingDefault: true,
}
const store = () => createPlumabookStore(hostBase)
const { writePost, listPosts, listAllPosts, readPost, readPostAny, removePost, restorePost, kindsFor, setKind } = new Proxy({} as ReturnType<typeof store>, { get: (_t, k) => (...a: unknown[]) => (store() as never)[k](...a) })

// Invented posts; the two founders are the sample team's two keys, ada and bo.
const post = (key: string, over: Partial<Post> = {}): Post => ({
  key, author: 'ada', kind: 'shipped', at: '2000-01-02T10:00:00.000Z', text: 'a panel reads it first¹.', caption: '', media: [],
  proofs: [{ n: 1, url: 'https://github.com/Acme/widgets/commit/a6938303d', repo: 'widgets', ref: 'a6938303d' }],
  repos: ['widgets'], ...over,
})

beforeEach(() => { fb = fakeFirebase() })

describe('writePost', () => {
  it('writes a post once, and an identical second write is the same', async () => {
    expect(await writePost(post('a'))).toBe('written')
    expect(await writePost(post('a'))).toBe('same')
    expect(fb.docs.size).toBe(1)
  })
  it('a changed post under the same key is written again', async () => {
    await writePost(post('a'))
    expect(await writePost(post('a', { text: 'new words¹' }))).toBe('written')
    expect((await readPost('bo', 'a'))?.text).toBe('new words¹')
  })
  it('refuses a removed key forever, and keeps what was removed', async () => {
    await writePost(post('a'))
    expect(await removePost('bo', 'a')).toBe('removed')
    expect(await writePost(post('a', { text: 'again¹' }))).toBe('refused-removed')
    expect(await writePost(post('a'))).toBe('refused-removed')
    expect(await readPost('ada', 'a')).toBeNull()
    expect(fb.docs.size).toBe(1)
  })
})

describe('a post belongs to its author', () => {
  it('another founder\'s write under the same key is refused and changes nothing; the author may update their own', async () => {
    await writePost(post('a'))
    expect(await writePost(post('a', { author: 'bo', text: 'hijacked¹' }))).toBe('refused-not-yours')
    expect((await readPost('ada', 'a'))?.text).toBe('a panel reads it first¹.')
    expect((await readPost('ada', 'a'))?.author).toBe('ada')
    expect(await writePost(post('a', { text: 'updated by the author¹' }))).toBe('written')
    expect((await readPost('bo', 'a'))?.text).toBe('updated by the author¹')
  })
})

describe('readPostAny', () => {
  it('answers a removed post with who removed it, which readPost never does', async () => {
    await writePost(post('a'))
    await removePost('bo', 'a', new Date('2000-01-03T00:00:00.000Z'))
    expect(await readPost('ada', 'a')).toBeNull()
    expect(await readPostAny('ada', 'a')).toMatchObject({ key: 'a', removed: { by: 'bo' } })
    expect(await readPostAny('ada', 'nope')).toBeNull()
  })
})

describe('listPosts', () => {
  it('hides removed posts and sorts newest first', async () => {
    await writePost(post('old', { at: '2000-01-01T00:00:00.000Z' }))
    await writePost(post('new', { at: '2000-01-03T00:00:00.000Z' }))
    await writePost(post('mid', { at: '2000-01-02T00:00:00.000Z' }))
    await removePost('ada', 'mid')
    expect((await listPosts('ada')).map((p) => p.key)).toEqual(['new', 'old'])
  })
  it('pages by `before` and caps the page at 200', async () => {
    for (let i = 0; i < 205; i++) await writePost(post(`k${String(i).padStart(3, '0')}`, { at: new Date(Date.UTC(2000, 0, 1, 0, 0, i)).toISOString() }))
    expect(await listPosts('ada', { limit: 1000 })).toHaveLength(200)
    const first = await listPosts('ada', { limit: 3 })
    expect(first.map((p) => p.key)).toEqual(['k204', 'k203', 'k202'])
    expect((await listPosts('ada', { limit: 2, before: first[2].at })).map((p) => p.key)).toEqual(['k201', 'k200'])
  })
  it('filters mine and kind, and limits', async () => {
    await writePost(post('g1', { at: '2000-01-01T00:00:00.000Z' }))
    await writePost(post('w1', { author: 'bo', kind: 'dream', at: '2000-01-02T00:00:00.000Z' }))
    await writePost(post('g2', { kind: 'dream', at: '2000-01-03T00:00:00.000Z' }))
    expect((await listPosts('ada', { mine: true })).map((p) => p.key)).toEqual(['g2', 'g1'])
    expect((await listPosts('ada', { kind: 'dream' })).map((p) => p.key)).toEqual(['g2', 'w1'])
    expect((await listPosts('bo', { mine: true, kind: 'dream' })).map((p) => p.key)).toEqual(['w1'])
    expect((await listPosts('ada', { limit: 2 })).map((p) => p.key)).toEqual(['g2', 'w1'])
  })
})

describe('listAllPosts', () => {
  it('is both founders\' posts, removed ones included, from `since` on', async () => {
    await writePost(post('g1', { at: '2000-01-01T00:00:00.000Z' }))
    await writePost(post('g2', { at: '2000-01-03T00:00:00.000Z' }))
    await writePost(post('b1', { author: 'bo', at: '2000-01-02T00:00:00.000Z' }))
    await removePost('bo', 'g1')
    expect((await listAllPosts('ada')).map((p) => [p.key, !!p.removed])).toEqual([['g2', false], ['b1', false], ['g1', true]])
    expect((await listAllPosts('ada', '2000-01-02T00:00:00.000Z')).map((p) => p.key)).toEqual(['g2', 'b1'])
  })
})

describe('removePost and restorePost', () => {
  it('restore brings a removed post back, and the key is writable again', async () => {
    await writePost(post('a'))
    await removePost('bo', 'a')
    expect(await restorePost('ada', 'a')).toBe('restored')
    expect((await listPosts('ada')).map((p) => p.key)).toEqual(['a'])
    expect(await writePost(post('a'))).toBe('same')
  })
  it('says missing for a key that is not there', async () => {
    expect(await removePost('ada', 'nope')).toBe('missing')
    expect(await restorePost('ada', 'nope')).toBe('missing')
  })
})

describe('kinds', () => {
  it('every kind is on until the founder switches it off, and each founder has their own', async () => {
    const all = await kindsFor('ada')
    expect(Object.values(all).every((v) => v === true)).toBe(true)
    expect(Object.keys(all)).toEqual(expect.arrayContaining(['shipped', 'milestone', 'codified', 'kudos-wins', 'dream']))
    await setKind('ada', 'dream', false)
    expect((await kindsFor('ada')).dream).toBe(false)
    expect((await kindsFor('ada')).shipped).toBe(true)
    expect((await kindsFor('bo')).dream).toBe(true)
    await setKind('ada', 'dream', true)
    expect((await kindsFor('ada')).dream).toBe(true)
  })
})

// New in the module: an app may let any member take a post down ('any-member'), or let only the
// author do it ('author'). Either way a stranger gets 'missing', as the origin's `false`.
describe('who may take a post down', () => {
  const authorOnly = () => createPlumabookStore({
    db: () => fb.db as never, collections: { posts: 'pb_posts', kinds: 'pb_kinds', posting: 'pb_posting' },
    isMember: (k) => k === 'ada' || k === 'bo', removal: 'author', postingDefault: true,
  })
  it('with removal "author", only the author removes or restores; the other member is not-yours and nothing changes', async () => {
    await writePost(post('a'))
    expect(await authorOnly().removePost('bo', 'a')).toBe('not-yours')
    expect(await readPost('ada', 'a')).not.toBeNull()
    expect(await authorOnly().removePost('ada', 'a')).toBe('removed')
    expect(await authorOnly().restorePost('bo', 'a')).toBe('not-yours')
    expect(await readPost('ada', 'a')).toBeNull()
    expect(await authorOnly().restorePost('ada', 'a')).toBe('restored')
  })
  it('a stranger removes nothing, in either mode', async () => {
    await writePost(post('a'))
    expect(await removePost('cy', 'a')).toBe('missing')
    expect(await authorOnly().removePost('cy', 'a')).toBe('missing')
    expect(await readPost('ada', 'a')).not.toBeNull()
  })
})

// New in 0.2.1 (Task 7 of the leadership kit): whether a member's Pluma posts at all, and removal by the author only.
describe('the member\'s yes', () => {
  it('off until the member says yes, when the default is off; the yes is kept with its time', async () => {
    const s = createPlumabookStore({ ...hostBase, postingDefault: false, removal: 'author' })
    expect((await s.postingFor('ada')).on).toBe(false)
    const y = await s.setPosting('ada', true, new Date('2000-01-03T00:00:00.000Z'))
    expect(y).toEqual({ on: true, at: '2000-01-03T00:00:00.000Z' })
    expect((await s.postingFor('ada')).on).toBe(true)
  })
  it('each member answers for themself; a no is kept with its time too', async () => {
    const s = createPlumabookStore({ ...hostBase, postingDefault: false, removal: 'author' })
    await s.setPosting('ada', true, new Date('2000-01-03T00:00:00.000Z'))
    expect(await s.postingFor('bo')).toEqual({ on: false, at: null })
    await s.setPosting('ada', false, new Date('2000-01-04T00:00:00.000Z'))
    expect(await s.postingFor('ada')).toEqual({ on: false, at: '2000-01-04T00:00:00.000Z' })
  })
  it('a member who never answered follows the default; with the default on, a no still holds', async () => {
    const s = createPlumabookStore(hostBase)
    expect(await s.postingFor('ada')).toEqual({ on: true, at: null })
    await s.setPosting('ada', false, new Date('2000-01-03T00:00:00.000Z'))
    expect((await s.postingFor('ada')).on).toBe(false)
  })
  it('a stranger is never on, and their answer is not kept', async () => {
    const s = createPlumabookStore(hostBase)
    expect(await s.postingFor('cy')).toEqual({ on: false, at: null })
    await s.setPosting('cy', true)
    expect(fb.docs.size).toBe(0)
    expect((await s.postingFor('cy')).on).toBe(false)
  })
})
describe('removing your own post', () => {
  it('with removal author, only the author takes a post down or brings it back', async () => {
    const s = createPlumabookStore({ ...hostBase, postingDefault: false, removal: 'author' })
    await s.writePost(post('a'))
    expect(await s.removePost('bo', 'a')).toBe('not-yours')
    expect(await s.readPost('bo', 'a')).not.toBeNull()
    expect(await s.removePost('ada', 'a')).toBe('removed')
    expect(await s.restorePost('bo', 'a')).toBe('not-yours')
    expect(await s.restorePost('ada', 'a')).toBe('restored')
  })
})
