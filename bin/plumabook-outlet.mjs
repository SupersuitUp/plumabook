#!/usr/bin/env node
// plumabook-outlet: put the plain PlumaBook outlet into a company workspace's context river.
//   npx -p @supersuit/plumabook plumabook-outlet install --workspace <dir> --url <https> --key-env <NAME> [--key-header <h>] [--api-base <path>] [--force] [--dry-run] [--json]
// Exit 0 done, 1 refused, 2 usage. It writes files only; it never reads, prints or stores the key itself.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { installOutlet } from '../src/outlet/outlet.mjs'

const HELP = `plumabook-outlet install --workspace <dir> --url <https://app> --key-env <NAME> [--key-header <header>] [--api-base <path>] [--force] [--dry-run] [--json]

Writes into <dir>/.agents/river: outlets/plumabook.mjs, sources/started.mjs, sources/ended.mjs, the "plumabook"
block of config.json (url, keyEnv, keyHeader, apiBase; other blocks are kept), and @supersuit/plumabook and
@supersuit/context-river in package.json. The key stays in the environment or ~/.agents/.env/credentials.env
under <NAME>; config only names it. --key-header defaults to authorization (sent as "Bearer <key>").
--api-base is where the app serves its PlumaBook doors: /api/plumabook (the default, the Cofounders app)
or /api/feed (an app made from the continent template).
--force replaces an outlet or source file this install did not write. --dry-run writes nothing.
Exit 0 done, 1 refused, 2 usage.`

const VALUE = new Set(['workspace', 'url', 'key-env', 'key-header', 'api-base'])
const FLAG = new Set(['force', 'dry-run', 'json', 'help'])
function parse(argv) {
  const flags = {}, rest = []
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (!a.startsWith('--')) { rest.push(a); continue }
    const [name, inline] = a.slice(2).split(/=(.*)/s)
    if (VALUE.has(name)) {
      const v = inline ?? argv[++i]
      if (v === undefined || (inline === undefined && v.startsWith('--'))) return { usage: `--${name} needs a value` }
      flags[name] = v
    } else if (FLAG.has(name) && inline === undefined) flags[name] = true
    else return { usage: `unknown flag --${name}` }
  }
  return { flags, rest }
}

function main() {
  const { flags, rest, usage } = parse(process.argv.slice(2))
  const json = process.argv.includes('--json')
  const out = (obj, line) => console.log(json ? JSON.stringify(obj, null, 2) : line)
  if (usage) { out({ ok: false, usage }, `${usage}\n\n${HELP}`); return 2 }
  if (flags.help || !rest.length) { console.log(HELP); return rest.length || flags.help ? 0 : 2 }
  if (rest[0] !== 'install' || rest.length > 1) { out({ ok: false, usage: 'the one command is install' }, HELP); return 2 }
  const missing = ['workspace', 'url', 'key-env'].filter((k) => !flags[k])
  if (missing.length) { const u = `missing ${missing.map((m) => `--${m}`).join(', ')}`; out({ ok: false, usage: u }, `${u}\n\n${HELP}`); return 2 }
  const workspace = resolve(flags.workspace)
  if (!existsSync(workspace)) { out({ ok: false, refused: `${workspace} does not exist` }, `refused: ${workspace} does not exist`); return 1 }
  try {
    const r = installOutlet({
      workspace, url: flags.url, keyEnv: flags['key-env'], keyHeader: flags['key-header'] ?? 'authorization', apiBase: flags['api-base'] ?? '/api/plumabook',
      force: flags.force === true, dryRun: flags['dry-run'] === true,
      read: (p) => readFileSync(p, 'utf8'), exists: (p) => existsSync(p),
      write: (p, t) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, t) },
    })
    const verb = flags['dry-run'] ? 'would write' : 'wrote'
    const next = [`npm install --prefix ${r.river}`, `set ${flags['key-env']} in each member's ~/.agents/.env/credentials.env`]
    out({ ok: true, dryRun: flags['dry-run'] === true, ...r, next },
      [...r.written.map((p) => `${verb} ${p}`), ...r.unchanged.map((p) => `unchanged ${p}`), 'next:', ...next.map((n) => `  ${n}`)].join('\n'))
    return 0
  } catch (e) {
    out({ ok: false, refused: String(e?.message ?? e) }, `refused: ${e?.message ?? e}`)
    return 1
  }
}

process.exitCode = main()
