import { test } from 'node:test'
import assert from 'node:assert/strict'
import { installOutlet } from '../../src/outlet/outlet.mjs'

const fakeFs = () => {
  const files = new Map()
  return { files, write: (p, t) => files.set(p, t), read: (p) => files.get(p) ?? null, exists: (p) => files.has(p) }
}

test('install writes the outlet, the two sources and the config block, and no secret', () => {
  const files = new Map()
  installOutlet({ workspace: '/co', url: 'https://co.example', keyEnv: 'CONTINENT_AGENT_KEY_ACME', keyHeader: 'x-continent-agent-key',
    write: (p, t) => files.set(p, t), read: (p) => files.get(p) ?? null, exists: (p) => files.has(p) })
  assert.ok(files.has('/co/.agents/river/outlets/plumabook.mjs'))
  assert.ok(files.has('/co/.agents/river/sources/started.mjs'))
  assert.ok(files.has('/co/.agents/river/sources/ended.mjs'))
  const cfg = JSON.parse(files.get('/co/.agents/river/config.json'))
  assert.deepEqual(cfg.plumabook, { url: 'https://co.example', keyEnv: 'CONTINENT_AGENT_KEY_ACME', keyHeader: 'x-continent-agent-key' })
  assert.doesNotMatch(files.get('/co/.agents/river/config.json'), /key"\s*:\s*"[A-Za-z0-9]{20,}/)
})
test('install refuses a url that is not https', () => {
  assert.throws(() => installOutlet({ workspace: '/co', url: 'http://co.example', keyEnv: 'K', write() {}, read: () => null, exists: () => false }), /https/)
})
test('install keeps the other config blocks and dependencies, and names both packages', () => {
  const f = fakeFs()
  f.write('/co/.agents/river/config.json', JSON.stringify({ timeZone: 'America/Chicago', journey: { since: '2026-10-12' } }))
  f.write('/co/.agents/river/package.json', JSON.stringify({ name: 'co-river', private: true, type: 'module', dependencies: { other: '1.0.0', '@supersuit/context-river': 'file:vendor/cr.tgz' } }))
  installOutlet({ workspace: '/co', url: 'https://co.example/', keyEnv: 'CO_KEY', ...f })
  const cfg = JSON.parse(f.files.get('/co/.agents/river/config.json'))
  assert.equal(cfg.timeZone, 'America/Chicago')
  assert.deepEqual(cfg.journey, { since: '2026-10-12' })
  assert.deepEqual(cfg.plumabook, { url: 'https://co.example', keyEnv: 'CO_KEY', keyHeader: 'authorization' })
  const pkg = JSON.parse(f.files.get('/co/.agents/river/package.json'))
  assert.equal(pkg.name, 'co-river')
  assert.equal(pkg.dependencies.other, '1.0.0')
  assert.equal(pkg.dependencies['@supersuit/context-river'], 'file:vendor/cr.tgz')
  assert.match(pkg.dependencies['@supersuit/plumabook'], /^\^0\.3\./)
})
test('the installed files import only the package, and each source is named for its moment', () => {
  const f = fakeFs()
  installOutlet({ workspace: '/co', url: 'https://co.example', keyEnv: 'CO_KEY', ...f })
  assert.match(f.files.get('/co/.agents/river/outlets/plumabook.mjs'), /export \{ default \} from '@supersuit\/plumabook\/outlet'/)
  assert.match(f.files.get('/co/.agents/river/sources/started.mjs'), /plainSources\(\)\.started/)
  assert.match(f.files.get('/co/.agents/river/sources/ended.mjs'), /plainSources\(\)\.ended/)
})
test('install refuses to replace an outlet the company wrote itself, and a bad key variable or header', () => {
  const f = fakeFs()
  f.write('/co/.agents/river/outlets/plumabook.mjs', '// our own outlet\n')
  assert.throws(() => installOutlet({ workspace: '/co', url: 'https://co.example', keyEnv: 'CO_KEY', ...f }), /already holds/)
  assert.equal(f.files.get('/co/.agents/river/outlets/plumabook.mjs'), '// our own outlet\n')
  assert.throws(() => installOutlet({ workspace: '/x', url: 'https://co.example', keyEnv: 'co key', ...fakeFs() }), /variable/)
  assert.throws(() => installOutlet({ workspace: '/x', url: 'https://co.example', keyEnv: 'CO_KEY', keyHeader: 'bad header', ...fakeFs() }), /header/)
})
test('install run twice writes the same files', () => {
  const f = fakeFs()
  installOutlet({ workspace: '/co', url: 'https://co.example', keyEnv: 'CO_KEY', ...f })
  const first = new Map(f.files)
  installOutlet({ workspace: '/co', url: 'https://co.example', keyEnv: 'CO_KEY', ...f })
  assert.deepEqual(f.files, first)
})
test('a refusal never repeats a user or password from the url', () => {
  for (const url of ['http://user:pass@example.com', 'https://user:pass@example.com']) {
    let message = ''
    try { installOutlet({ workspace: '/co', url, keyEnv: 'CO_KEY', write() {}, read: () => null, exists: () => false }) } catch (e) { message = e.message }
    assert.ok(message, `${url} is refused`)
    assert.doesNotMatch(message, /user|pass/)
    assert.match(message, /\*\*\*@example\.com/)
  }
})
