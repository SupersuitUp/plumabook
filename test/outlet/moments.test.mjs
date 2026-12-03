import { test } from 'node:test'
import assert from 'node:assert/strict'
import { startedPost, adoptOpenKey, workingKey, finishedPost, foldLines } from '../../src/outlet/moments.mjs'

const started = { moment: 'started', superproject: 'invoice-reminders', title: 'Invoice reminders', step: 'The overdue list', session: 's1', at: '2026-12-01T20:14:00.000Z' }

test('a started moment becomes one working post with no proof, keyed by superproject and session', () => {
  const p = startedPost(started, {})
  assert.equal(p.kind, 'working')
  assert.equal(p.key, workingKey('invoice-reminders', 's1'))
  assert.deepEqual(p.proofs, [])
  assert.equal(p.text, 'working on invoice reminders. the overdue list is the first piece.')
  assert.deepEqual(p.progress, { state: 'in-progress', startedAt: started.at, superproject: 'invoice-reminders', session: 's1' })
})
test('no title, no post', () => { assert.equal(startedPost({ ...started, title: '' }, {}), null) })
test('no step: the post says only what is being worked on', () => {
  assert.equal(startedPost({ ...started, step: null }, {}).text, 'working on invoice reminders.')
})
test('the working key is w- and twenty hex characters, and differs by session', () => {
  assert.match(workingKey('a', 'b'), /^w-[0-9a-f]{20}$/)
  assert.notEqual(workingKey('a', 's1'), workingKey('a', 's2'))
})
test('a finished post for a superproject this session opened takes the open post\'s key', () => {
  const open = [{ key: workingKey('invoice-reminders', 's1'), own: true, kind: 'working', progress: { superproject: 'invoice-reminders', session: 's1' } }]
  const done = { key: 'abc', kind: 'shipped', project: 'invoice-reminders', session: 's1', text: 'live', proofs: [{}] }
  assert.equal(adoptOpenKey(done, open, { session: 's1' }).key, workingKey('invoice-reminders', 's1'))
  assert.equal(adoptOpenKey({ ...done, project: 'other' }, open, { session: 's1' }).key, 'abc')
  assert.equal(adoptOpenKey(done, [{ ...open[0], own: false }], { session: 's1' }).key, 'abc')
})
test('the open post is matched on its progress session, never another session\'s, and a removed one is skipped', () => {
  const open = { key: 'w-open', own: true, kind: 'working', removed: false, progress: { superproject: 'invoice-reminders', session: 's1' } }
  const done = { key: 'abc', kind: 'shipped', project: 'invoice-reminders', session: 's1', text: 'live', proofs: [{}] }
  assert.equal(adoptOpenKey(done, [{ ...open, progress: { ...open.progress, session: 's2' } }], { session: 's1' }).key, 'abc')
  assert.equal(adoptOpenKey(done, [{ ...open, removed: true }], { session: 's1' }).key, 'abc')
  assert.equal(adoptOpenKey(done, [{ ...open, progress: undefined }], { session: 's1' }).key, 'abc')
  assert.equal(adoptOpenKey(done, [open], { session: 's1' }).key, 'w-open')
})

test('a landed line links its own words to its commit, with no mark', () => {
  const p = finishedPost({ commit: 'a6938303d', text: 'Shipped the gate', day: '2026-12-03T10:00:00Z', project: 'x', session: 's1' }, { repo: 'Acme/w' })
  assert.equal(p.text, 'shipped the gate')
  assert.deepEqual(p.links, [{ start: 0, end: 16, url: 'https://github.com/Acme/w/commit/a6938303d' }])
  assert.equal(p.proofs[0].n, undefined)
})
test('folded lines each link to their own proof', () => {
  const a = finishedPost({ commit: 'a6938303d', text: 'one', day: '2026-12-03T10:00:00Z', project: 'x', session: 's1' }, { repo: 'Acme/w' })
  const b = finishedPost({ commit: 'b6938303d', text: 'two', day: '2026-12-03T11:00:00Z', project: 'x', session: 's1' }, { repo: 'Acme/w' })
  const { post } = foldLines([a, b], { key: 'k' })
  assert.equal(post.text, 'one. two')
  assert.deepEqual(post.links.map((l) => post.text.slice(l.start, l.end)), ['one', 'two'])
  assert.deepEqual(post.links.map((l) => l.url), post.proofs.map((p) => p.url))
})
