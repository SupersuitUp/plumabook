import { test } from 'node:test'
import { readFileSync } from 'node:fs'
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
  assert.deepEqual(cfg.plumabook, { url: 'https://co.example', keyEnv: 'CONTINENT_AGENT_KEY_ACME', keyHeader: 'x-continent-agent-key', apiBase: '/api/plumabook' })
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
  assert.deepEqual(cfg.plumabook, { url: 'https://co.example', keyEnv: 'CO_KEY', keyHeader: 'authorization', apiBase: '/api/plumabook' })
  const pkg = JSON.parse(f.files.get('/co/.agents/river/package.json'))
  assert.equal(pkg.name, 'co-river')
  assert.equal(pkg.dependencies.other, '1.0.0')
  assert.equal(pkg.dependencies['@supersuit/context-river'], 'file:vendor/cr.tgz')
  const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))
  assert.equal(pkg.dependencies['@supersuit/plumabook'], `^${version}`)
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
test('install writes the apiBase it is given, and refuses a bad one', () => {
  const f = fakeFs()
  installOutlet({ workspace: '/co', url: 'https://co.example', keyEnv: 'CO_KEY', apiBase: '/api/feed', ...f })
  assert.equal(JSON.parse(f.files.get('/co/.agents/river/config.json')).plumabook.apiBase, '/api/feed')
  for (const bad of ['api/feed', 'https://other.example/api', '/api/../x']) {
    assert.throws(() => installOutlet({ workspace: '/x', url: 'https://co.example', keyEnv: 'CO_KEY', apiBase: bad, ...fakeFs() }), /apiBase|api base/)
  }
})
test('the install command writes --api-base and names both next steps, with the variable it was given', async () => {
  const { mkdtempSync, readFileSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { execFileSync } = await import('node:child_process')
  const dir = mkdtempSync(join(tmpdir(), 'plumabook-install-'))
  try {
    const bin = new URL('../../bin/plumabook-outlet.mjs', import.meta.url).pathname
    const text = execFileSync(process.execPath, [bin, 'install', '--workspace', dir, '--url', 'https://co.example', '--key-env', 'ACME_AGENT_KEY', '--api-base', '/api/feed'], { encoding: 'utf8' })
    assert.equal(JSON.parse(readFileSync(join(dir, '.agents/river/config.json'), 'utf8')).plumabook.apiBase, '/api/feed')
    assert.ok(text.includes(`npm install --prefix ${join(dir, '.agents', 'river')}`), text)
    assert.match(text, /set ACME_AGENT_KEY in each member's ~\/\.agents\/\.env\/credentials\.env/)
    let refused = null
    try { execFileSync(process.execPath, [bin, 'install', '--workspace', dir, '--url', 'https://co.example', '--key-env', 'ACME_AGENT_KEY', '--api-base', 'https://other.example/api'], { encoding: 'utf8' }) } catch (e) { refused = e }
    assert.equal(refused?.status, 1)
    assert.match(refused.stdout, /apiBase/)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
