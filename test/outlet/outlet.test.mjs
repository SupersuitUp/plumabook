import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defineOutlet, openReceipts, runOutlet } from '@supersuit/context-river'
import { makeDoor, makePlainOutlet, plainSources, workingKey, foldLines, shippedKey, TEXT_MAX, LINKS_MAX } from '../../src/outlet/outlet.mjs'
import plainOutlet from '../../src/outlet/outlet.mjs'

const NOW = new Date('2026-12-01T22:00:00.000Z')
const SHA = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678'
const started = { moment: 'started', superproject: 'invoice-reminders', title: 'Invoice reminders', step: 'The overdue list', session: 's1', at: '2026-12-01T20:14:00.000Z' }
const rows = [
  { project: 'invoice-reminders', file: 'superprojects/invoice-reminders/STATE.md', day: '2026-12-01T21:40:00Z', text: 'The overdue list sends its first reminder (by: ada-lark; step: s2)', step: 's2', by: 'ada-lark', commit: SHA, session: 's1' },
  { project: 'invoice-reminders', file: 'superprojects/invoice-reminders/STATE.md', day: '2026-12-01T21:00:00Z', text: 'Reminder copy written', step: null, by: null, commit: SHA.replace('a1', 'b2'), session: 's1' },
  { project: 'garden-plan', file: 'superprojects/garden-plan/STATE.md', day: '2026-12-01', text: 'Beds measured', step: null, by: null, commit: SHA, session: 's1' },
  { project: 'invoice-reminders', file: 'superprojects/invoice-reminders/STATE.md', day: '2026-12-01', text: 'Another session', step: null, by: null, commit: SHA, session: 's9' },
]
const ctx = (payload, config = {}) => ({ workspace: '/co', timeZone: 'UTC', payload, config: { plumabook: { repo: 'acme-co/acme-hq', ...config } } })
const itemOf = (post, source = 'started') => ({ source, id: post.key, at: post.at, data: { post } })

function fakeDoor(answers = {}) {
  const sent = []
  return {
    sent,
    async sendPost(post) { sent.push(post); return answers.send ? answers.send(post) : { result: 'created', key: post.key } },
    async feedAndMe() { if (answers.feed instanceof Error) throw answers.feed; return { me: 'ada', posts: answers.feed ?? [] } },
  }
}
const outletWith = (door, over = {}) => makePlainOutlet({ door, dncNames: async () => [], exists: async () => true, log: () => {}, now: () => NOW, dry: false, ...over })

test('the plain outlet is a context-river outlet over the two moments', () => {
  assert.equal(plainOutlet.name, 'plumabook')
  assert.deepEqual(plainOutlet.sources, ['started', 'ended'])
  assert.equal(plainOutlet.bundle, 'item')
  assert.equal(typeof plainOutlet.qualifies, 'function')
  assert.equal(typeof plainOutlet.publish, 'function')
})

test('the started source gathers one working item from a started payload, and nothing from any other', async () => {
  const { started: src } = plainSources({ log: () => {}, now: () => NOW })
  assert.equal(src.name, 'started')
  const [item] = await src.gather(ctx(started))
  assert.equal(item.id, workingKey('invoice-reminders', 's1'))
  assert.equal(item.at, started.at)
  assert.equal(item.data.post.kind, 'working')
  assert.deepEqual(await src.gather(ctx({ moment: 'ended', session: 's1', superprojects: [] })), [])
  assert.deepEqual(await src.gather(ctx(null)), [])
  assert.deepEqual(await src.gather(ctx({ moment: 'started', superproject: 'x' })), [])
})

test('the ended source turns this session\'s landed lines into one group for each superproject, each line with its commit as proof 1', async () => {
  const seen = []
  const { ended: src } = plainSources({ log: () => {}, now: () => NOW, history: async (ws, after) => { seen.push([ws, after]); return rows } })
  assert.equal(src.name, 'ended')
  const items = await src.gather(ctx({ moment: 'ended', session: 's1', superprojects: ['invoice-reminders'] }))
  assert.equal(seen[0][0], '/co')
  assert.equal(items.length, 1)
  const g = items[0].data.post
  assert.equal(g.kind, 'shipped')
  assert.equal(g.adopt, true)
  assert.equal(g.lines.length, 2)
  const [a, b] = g.lines
  assert.equal(a.text, 'the overdue list sends its first reminder')
  assert.deepEqual(a.proofs, [{ url: `https://github.com/acme-co/acme-hq/commit/${SHA}`, repo: 'acme-hq', ref: SHA }])
  assert.equal(a.at, '2026-12-01T21:40:00.000Z')
  assert.equal(b.text, 'reminder copy written')
  assert.notEqual(a.key, b.key)
})

test('the ended source with no superprojects named keeps every line of the session, and never throws', async () => {
  const { ended: src } = plainSources({ log: () => {}, now: () => NOW, history: async () => rows })
  assert.equal((await src.gather(ctx({ moment: 'ended', session: 's1', superprojects: [] }))).length, 2)
  const broken = plainSources({ log: () => {}, now: () => NOW, history: async () => { throw new Error('no reader') } }).ended
  assert.deepEqual(await broken.gather(ctx({ moment: 'ended', session: 's1', superprojects: [] })), [])
  const noRepo = plainSources({ log: () => {}, now: () => NOW, history: async () => rows, originRepo: async () => null }).ended
  assert.deepEqual(await noRepo.gather({ workspace: '/co', payload: { moment: 'ended', session: 's1', superprojects: [] }, config: {} }), [])
})

test('publish sends a working post as it is, with no proof and its progress', async () => {
  const door = fakeDoor()
  const { started: src } = plainSources({ log: () => {}, now: () => NOW })
  const [item] = await src.gather(ctx(started))
  const r = await outletWith(door).publish({ key: item.id, items: [item] }, ctx(started))
  assert.deepEqual(r, {})
  assert.equal(door.sent.length, 1)
  assert.equal(door.sent[0].kind, 'working')
  assert.deepEqual(door.sent[0].progress.session, 's1')
})

const open = { key: workingKey('invoice-reminders', 's1'), own: true, kind: 'working', removed: false, progress: { state: 'in-progress', superproject: 'invoice-reminders', session: 's1', startedAt: started.at } }
const endedItems = async () => (await plainSources({ log: () => {}, now: () => NOW, history: async () => rows }).ended
  .gather(ctx({ moment: 'ended', session: 's1', superprojects: ['invoice-reminders'] }))).map((it) => ({ ...it, source: 'ended' }))

test('two landed lines for one superproject become one post under the open key, with both proofs', async () => {
  const door = fakeDoor({ feed: [open] })
  const [item] = await endedItems()
  assert.deepEqual(await outletWith(door).publish({ key: item.id, items: [item] }, ctx(null)), {})
  assert.equal(door.sent.length, 1)
  const p = door.sent[0]
  assert.equal(p.key, open.key)
  assert.equal(p.kind, 'shipped')
  assert.equal(p.text, 'reminder copy written. the overdue list sends its first reminder')
  assert.deepEqual(p.proofs.map((x) => [x.ref]), [[SHA.replace('a1', 'b2')], [SHA]])
  assert.equal(p.at, '2026-12-01T21:40:00.000Z')
  for (const k of ['project', 'session', 'adopt', 'lines']) assert.equal(k in p, false)
})

test('with no open post from this session, the lines still fold into one post, under the newest line\'s own key', async () => {
  const door = fakeDoor({ feed: [{ ...open, progress: { ...open.progress, session: 's2' } }] })
  const [item] = await endedItems()
  assert.deepEqual(await outletWith(door).publish({ key: item.id, items: [item] }, ctx(null)), {})
  assert.equal(door.sent.length, 1)
  const p = door.sent[0]
  assert.equal(p.key, shippedKey(rows[0]))
  assert.notEqual(p.key, open.key)
  assert.equal(p.text, 'reminder copy written. the overdue list sends its first reminder')
  assert.deepEqual(p.proofs.map((x) => [x.ref]), [[SHA.replace('a1', 'b2')], [SHA]])
  for (const k of ['project', 'session', 'adopt', 'lines']) assert.equal(k in p, false)
})

test('a line that did not fit is never checked, so its missing proof does not hold the post', async () => {
  const lostSha = 'f'.repeat(39) + '0'
  const many = Array.from({ length: 10 }, (_, i) => ({ ...rows[0], day: `2026-12-01T21:${String(10 + i).padStart(2, '0')}:00Z`, text: `step ${i}`, commit: i === 0 ? lostSha : SHA }))
  const items = (await plainSources({ log: () => {}, now: () => NOW, history: async () => many }).ended
    .gather(ctx({ moment: 'ended', session: 's1', superprojects: [] }))).map((it) => ({ ...it, source: 'ended' }))
  const asked = []
  const door = fakeDoor()
  const r = await outletWith(door, { exists: async (url) => { asked.push(url); return !url.endsWith(lostSha) } }).publish({ key: 'b', items }, ctx(null))
  assert.deepEqual(r, {})
  assert.equal(door.sent.length, 1)
  assert.equal(door.sent[0].proofs.length, LINKS_MAX)
  assert.ok(asked.every((u) => !u.endsWith(lostSha)))
  assert.doesNotMatch(door.sent[0].text, /step 0/)
})

test('folding keeps the newest lines that fit the app\'s limits and names the rest', () => {
  const line = (i, text = `line ${i}`) => ({ key: `k${i}`, kind: 'shipped', at: `2026-12-01T10:${String(i).padStart(2, '0')}:00.000Z`, text, links: [{ start: 0, end: text.length, url: `https://github.com/acme-co/acme-hq/commit/${SHA}` }], proofs: [{ url: `https://github.com/acme-co/acme-hq/commit/${SHA}`, repo: 'acme-hq', ref: SHA }], project: 'p', session: 's1' })
  const twelve = Array.from({ length: 12 }, (_, i) => line(i))
  const { post, dropped } = foldLines(twelve, { key: 'w-open' })
  assert.equal(post.proofs.length, LINKS_MAX)
  assert.deepEqual(dropped.map((d) => d.key), ['k3', 'k2', 'k1', 'k0'])
  assert.match(post.text, /^line 4\. /)
  assert.match(post.text, /line 11$/)
  const long = [line(1, 'a'.repeat(1200)), line(2, 'b'.repeat(1200))]
  const cut = foldLines(long, { key: 'w-open' })
  assert.ok(cut.post.text.length <= TEXT_MAX)
  assert.equal(cut.post.proofs.length, 1)
  assert.match(cut.post.text, /^b+$/)
  assert.deepEqual(cut.dropped.map((d) => d.key), ['k1'])
  const huge = foldLines([line(1, 'c'.repeat(2500))], { key: 'w-open' })
  assert.ok(huge.post.text.length <= TEXT_MAX)
  assert.ok(huge.post.text.length > 1900)
  assert.match(huge.post.text, /^c+\.\.\.$/)
  assert.equal(huge.post.proofs.length, 1)
  assert.deepEqual(huge.dropped, [])
})

test('a 409 not-on is dropped and said as not-on: nothing stays pending, and the next run does not send it', async () => {
  const lines = []
  let calls = 0
  const door = fakeDoor({ send: () => { calls++; return { result: 'not-on' } } })
  const outlet = defineOutlet(outletWith(door, { log: (l) => lines.push(l) }))
  const sources = plainSources({ log: () => {}, now: () => NOW })
  const receipts = openReceipts(mkdtempSync(join(tmpdir(), 'plumabook-outlet-')), 'plumabook')
  const first = await runOutlet(outlet, { sources, receipts, ctx: ctx(started) })
  assert.equal(calls, 1)
  assert.deepEqual(first.failed, [])
  assert.deepEqual(receipts.pendingItems(), [])
  assert.match(lines.join('\n'), /not-on: posting is off/)
  const second = await runOutlet(outlet, { sources, receipts, ctx: ctx(started) })
  assert.equal(calls, 1)
  assert.deepEqual(second.published, [])
  assert.deepEqual(receipts.pendingItems(), [])
})

test('a post the app removed is not sent again', async () => {
  const door = fakeDoor({ send: () => ({ result: 'removed' }) })
  const item = itemOf((await plainSources({ now: () => NOW }).started.gather(ctx(started)))[0].data.post)
  const r = await outletWith(door).publish({ key: 'b', items: [item] }, ctx(started))
  assert.deepEqual(r.removed, ['started:' + item.id])
})

test('the do-not-contact stop uses the module\'s own check: a listed name is never sent, an unreadable list keeps the post', async () => {
  const post = { ...(await plainSources({ now: () => NOW }).started.gather(ctx({ ...started, title: 'Lunch with Zed Quill' })))[0].data.post }
  const door = fakeDoor()
  const r = await outletWith(door, { dncNames: async () => ['Zed Quill'] }).publish({ key: 'b', items: [itemOf(post)] }, ctx(started))
  assert.deepEqual(r.removed, ['started:' + post.key])
  assert.equal(door.sent.length, 0)
  const kept = await outletWith(door, { dncNames: async () => { throw new Error('people folder') } }).publish({ key: 'b', items: [itemOf(post)] }, ctx(started))
  assert.equal(kept.failed.length, 1)
  assert.equal(door.sent.length, 0)
})

test('a proof GitHub does not have yet keeps the post for the next run; a door that throws never throws out of publish', async () => {
  const { ended: src } = plainSources({ log: () => {}, now: () => NOW, history: async () => rows })
  const [item] = await src.gather(ctx({ moment: 'ended', session: 's1', superprojects: ['garden-plan'] }))
  const door = fakeDoor()
  const r = await outletWith(door, { exists: async () => false }).publish({ key: 'b', items: [{ ...item, source: 'ended' }] }, ctx(null))
  assert.match(r.failed[0].reason, /not found on GitHub yet/)
  const boom = { sendPost: async () => { throw new Error('socket hang up') }, feedAndMe: async () => ({ posts: [] }) }
  const r2 = await outletWith(boom).publish({ key: 'b', items: [{ ...item, source: 'ended' }] }, ctx(null))
  assert.match(r2.failed[0].reason, /socket hang up/)
})

test('the door sends the key in the header it is told, to the url it is told, and reads 409s by their refusal', async () => {
  const calls = []
  const answers = [[201, { key: 'k' }], [409, { refused: 'not-on' }], [409, { refused: 'removed' }], [409, { refused: 'kind-off' }], [422, { problems: ['p'] }]]
  const fetchImpl = async (url, init) => { calls.push({ url, init }); const [status, body] = answers.shift(); return { status, json: async () => body } }
  const door = makeDoor({ env: { CO_KEY: 'k-123' }, fetchImpl, url: 'https://co.example/', urlEnv: 'UNSET_URL', keyEnv: 'CO_KEY', keyHeader: 'x-continent-agent-key', readCred: (n) => ({ CO_KEY: 'k-123' })[n] ?? null })
  assert.deepEqual(await door.sendPost({ key: 'k' }), { result: 'created', key: 'k' })
  assert.equal(calls[0].url, 'https://co.example/api/plumabook/agent/posts')
  assert.equal(calls[0].init.headers['x-continent-agent-key'], 'k-123')
  assert.equal(calls[0].init.headers.authorization, undefined)
  assert.equal((await door.sendPost({ key: 'k' })).result, 'not-on')
  assert.equal((await door.sendPost({ key: 'k' })).result, 'removed')
  assert.deepEqual(await door.sendPost({ key: 'k' }), { result: 'refused', refused: 'kind-off' })
  assert.deepEqual(await door.sendPost({ key: 'k' }), { result: 'problems', problems: ['p'] })
  const bearer = makeDoor({ env: {}, fetchImpl: async (url, init) => { calls.push({ url, init }); return { status: 200, json: async () => ({ same: true }) } }, urlEnv: 'CO_URL', keyEnv: 'CO_KEY', readCred: (n) => ({ CO_URL: 'https://co.example', CO_KEY: 'k-123' })[n] ?? null })
  await bearer.sendPost({ key: 'k' })
  assert.equal(calls.at(-1).init.headers.authorization, 'Bearer k-123')
  assert.throws(() => makeDoor({ url: 'http://co.example', keyEnv: 'CO_KEY', readCred: () => 'x' }).base(), /https/)
})

test('the door builds every path from its apiBase, and the default stays /api/plumabook', async () => {
  const urls = []
  const fetchImpl = async (url, init) => {
    urls.push(`${init?.method ?? 'GET'} ${new URL(url).pathname}`)
    if (init?.method === 'PUT') return { status: 200, json: async () => ({}) }
    if (String(url).includes('/agent/upload')) return { status: 200, json: async () => ({ path: 'p/x.png', url: 'https://storage.example/x', headers: {} }) }
    if (String(url).includes('/agent/posts?')) return { status: 200, json: async () => ({ me: 'ada', posts: [] }) }
    if (String(url).includes('/agent/engage')) return { status: 201, json: async () => ({}) }
    return { status: url.includes('/kinds') ? 200 : 201, json: async () => ({ key: 'k' }) }
  }
  const readCred = (n) => ({ CO_KEY: 'k-123' })[n] ?? null
  const feed = makeDoor({ fetchImpl, url: 'https://co.example', keyEnv: 'CO_KEY', readCred, apiBase: '/api/feed' })
  await feed.sendPost({ key: 'k' })
  await feed.uploadFile({ name: 'x.png', type: 'image', bytes: Buffer.from('x') })
  await feed.feedAndMe('2026-12-01T00:00:00.000Z')
  await feed.engage({ key: 'k', reaction: '🔥' })
  await feed.kinds()
  await feed.setKind('shipped', true)
  assert.deepEqual(urls, ['POST /api/feed/agent/posts', 'POST /api/feed/agent/upload', 'PUT /x', 'GET /api/feed/agent/posts', 'POST /api/feed/agent/engage', 'GET /api/feed/kinds', 'POST /api/feed/kinds'])
  urls.length = 0
  await makeDoor({ fetchImpl, url: 'https://co.example', keyEnv: 'CO_KEY', readCred }).sendPost({ key: 'k' })
  await makeDoor({ fetchImpl, url: 'https://co.example', keyEnv: 'CO_KEY', readCred, apiBase: '/api/feed/' }).sendPost({ key: 'k' })
  assert.deepEqual(urls, ['POST /api/plumabook/agent/posts', 'POST /api/feed/agent/posts'])
})

test('a bad apiBase is refused', () => {
  for (const bad of ['api/feed', 'https://other.example/api', '//other.example/api', '/api/../admin', '/api/feed?x=1', '', 7]) {
    assert.throws(() => makeDoor({ url: 'https://co.example', keyEnv: 'CO_KEY', readCred: () => 'x', apiBase: bad }), /apiBase/, String(bad))
  }
})

test('the plain outlet reaches the door at the apiBase its config names', async () => {
  const urls = []
  const fetchImpl = async (url) => { urls.push(new URL(url).pathname); return { status: 201, json: async () => ({ key: 'k' }) } }
  const [item] = await plainSources({ now: () => NOW }).started.gather(ctx(started))
  const realFetch = globalThis.fetch
  globalThis.fetch = fetchImpl
  process.env.CO_KEY_FOR_TEST = 'k-test'
  try {
    const out = makePlainOutlet({ dncNames: async () => [], exists: async () => true, log: () => {}, now: () => NOW, dry: false })
    const r = await out.publish({ key: 'b', items: [{ ...item, source: 'started' }] }, { workspace: '/co', payload: started, config: { plumabook: { url: 'https://co.example', keyEnv: 'CO_KEY_FOR_TEST', apiBase: '/api/feed' } } })
    assert.deepEqual(r, {}, JSON.stringify(r))
  } finally { globalThis.fetch = realFetch; delete process.env.CO_KEY_FOR_TEST }
  assert.deepEqual(urls, ['/api/feed/agent/posts'])
})
