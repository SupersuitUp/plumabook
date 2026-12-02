import { test } from 'node:test'
import assert from 'node:assert/strict'
import { makeDoor, makePlainOutlet, plainSources, workingKey } from '../../src/outlet/outlet.mjs'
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

test('the ended source turns this session\'s landed lines for its superprojects into shipped posts, each with its commit as proof 1', async () => {
  const seen = []
  const { ended: src } = plainSources({ log: () => {}, now: () => NOW, history: async (ws, after) => { seen.push([ws, after]); return rows } })
  assert.equal(src.name, 'ended')
  const items = await src.gather(ctx({ moment: 'ended', session: 's1', superprojects: ['invoice-reminders'] }))
  assert.equal(seen[0][0], '/co')
  assert.equal(items.length, 2)
  const [a, b] = items.map((i) => i.data.post)
  assert.equal(a.kind, 'shipped')
  assert.equal(a.text, 'the overdue list sends its first reminder¹')
  assert.deepEqual(a.proofs, [{ n: 1, url: `https://github.com/acme-co/acme-hq/commit/${SHA}`, repo: 'acme-hq', ref: SHA }])
  assert.equal(a.at, '2026-12-01T21:40:00.000Z')
  assert.equal(a.project, 'invoice-reminders')
  assert.equal(a.session, 's1')
  // Only the newest line of a superproject finishes its open post; the others post on their own keys.
  assert.equal(a.adopt, true)
  assert.equal(b.adopt, false)
  assert.notEqual(a.key, b.key)
})

test('the ended source with no superprojects named keeps every line of the session, and never throws', async () => {
  const { ended: src } = plainSources({ log: () => {}, now: () => NOW, history: async () => rows })
  assert.equal((await src.gather(ctx({ moment: 'ended', session: 's1', superprojects: [] }))).length, 3)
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

test('publish gives a finished post the key of the open post this session made, and sends no outlet-only field', async () => {
  const open = { key: workingKey('invoice-reminders', 's1'), own: true, kind: 'working', removed: false, progress: { state: 'in-progress', superproject: 'invoice-reminders', session: 's1', startedAt: started.at } }
  const door = fakeDoor({ feed: [open] })
  const { ended: src } = plainSources({ log: () => {}, now: () => NOW, history: async () => rows })
  const items = await src.gather(ctx({ moment: 'ended', session: 's1', superprojects: ['invoice-reminders'] }))
  const out = outletWith(door)
  for (const it of items) assert.deepEqual(await out.publish({ key: it.id, items: [{ ...it, source: 'ended' }] }, ctx(null)), {})
  assert.equal(door.sent[0].key, open.key)
  assert.notEqual(door.sent[1].key, open.key)
  for (const p of door.sent) for (const k of ['project', 'session', 'adopt']) assert.equal(k in p, false)
})

test('a 409 not-on is kept and reported as not-on, never as removed', async () => {
  const lines = []
  const door = fakeDoor({ send: () => ({ result: 'not-on' }) })
  const item = itemOf((await plainSources({ now: () => NOW }).started.gather(ctx(started)))[0].data.post)
  const r = await outletWith(door, { log: (l) => lines.push(l) }).publish({ key: 'b', items: [item] }, ctx(started))
  assert.equal(r.removed, undefined)
  assert.equal(r.failed.length, 1)
  assert.match(r.failed[0].reason, /not-on/)
  assert.match(lines.join('\n'), /posting is off/)
  assert.doesNotMatch(lines.join('\n'), /removed/)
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
