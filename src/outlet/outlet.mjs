// @supersuit/plumabook/outlet: the plain PlumaBook outlet any company installs in its workspace's context river, with no
// code of its own. Two moments feed it. `started`: a session claimed a superproject, so one working post opens (no proof,
// nothing claimed done). `ended`: the session's landed lines become shipped posts with their commit as proof. One post per
// session per superproject: when the session has an open post for it, every line folds into that one post, with every
// proof, and a superproject with no open post sends each line on its own. The Mac hands the moment to the run as
// the context-river payload:
//   { moment: 'started', superproject, title, step, session, at }
//   { moment: 'ended', session, superprojects: [slug, ...] }
//
// THE CONTRACT (Supersuit's hooks/session-end-outlets.mjs): the run is detached, so this never blocks a session, and it
// never throws into one. A source that cannot read answers nothing and says why on stderr (the run's log); a post that
// cannot be sent is kept for the next run with its reason; a post the app refuses for good is never sent again, and a
// post refused 409 not-on (the member's posting is off) is dropped, never held for after they say yes.
//
// The do-not-contact stop on this Mac is the module's own check (dncHash, dncProblems), the same one the app runs, over the
// names Supersuit's people records mark do-not-contact. A list that cannot be read keeps every post for the next run.
import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { dncHash, dncProblems, proofProblems } from '@supersuit/plumabook'
import { DEFAULT_API_BASE, apiBaseProblem, makeDoor } from './door.mjs'
import { endedPosts, foldLines, startedPost, adoptOpenKey } from './moments.mjs'

export { makeDoor, DncUnset, DEFAULT_API_BASE, apiBaseProblem } from './door.mjs'
export { workingKey, startedPost, adoptOpenKey, finishedPost, endedPosts, foldLines, shippedKey, TEXT_MAX, PROOFS_MAX, LINKS_MAX } from './moments.mjs'

export const OUTLET = 'plumabook'
export const SOURCES = Object.freeze(['started', 'ended'])
export const POSTED = Object.freeze(['working', 'shipped'])
// Supersuit's reader of landed lines: [{ project, file, day, text, step, by, commit, session }], newest first.
export const HISTORY_READER = '.agents/lib/supersuit-project-history.mjs'
const DNC_LIB = '.agents/lib/supersuit-do-not-contact.mjs'

const say0 = (l) => process.stderr.write(`plumabook: ${l}\n`)
const msg = (e) => String(e?.message ?? e).slice(0, 200)

/** The outlet's settings: the `plumabook` block of the river's config.json, over these defaults. */
export const settingsOf = (ctx) => ({ lookbackDays: 3, urlEnv: 'PLUMABOOK_URL', keyEnv: 'PLUMABOOK_AGENT_KEY', keyHeader: 'authorization', blockedWorkspaces: [], ...(ctx?.config?.plumabook ?? {}) })

// Supersuit's own library files, found through the installed runner, never a checkout path.
const runnerOf = (home = homedir()) => join(home, '.supersuit/bin/supersuit-lib')
const execOut = (cmd, args, timeout = 60_000) => new Promise((res, rej) =>
  execFile(cmd, args, { encoding: 'utf8', timeout, maxBuffer: 64 * 1024 * 1024 }, (e, out) => (e ? rej(e) : res(String(out)))))

/** This session's landed lines since a time, through Supersuit's reader. */
export async function defaultHistory(workspace, after) {
  const rows = JSON.parse(await execOut(runnerOf(), ['run', HISTORY_READER, 'since', '--root', workspace, '--after', after, '--json']))
  if (!Array.isArray(rows)) throw new Error('the history reader answered no list')
  return rows
}

/** The workspace's GitHub repository as owner/name, from its origin, or null. */
export async function defaultOriginRepo(workspace) {
  try {
    const url = (await execOut('git', ['-C', workspace, 'remote', 'get-url', 'origin'], 20_000)).trim()
    const m = /github\.com[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(url)
    return m ? `${m[1]}/${m[2]}` : null
  } catch { return null }
}

/** Every name the people records of these workspaces mark do-not-contact. Throws when any cannot be read. */
export async function defaultDncNames(workspaces) {
  const path = (await execOut(runnerOf(), [DNC_LIB], 20_000)).trim()
  if (!path) throw new Error('Supersuit\'s do-not-contact reader could not be found')
  const lib = await import(pathToFileURL(path).href)
  const names = []
  for (const ws of workspaces) for (const p of lib.doNotContactPeople(ws)) names.push(...(p?.names ?? []), ...(p?.name ? [p.name] : []))
  return names.filter((n) => typeof n === 'string' && n.trim())
}

// Whether a pinned GitHub proof exists yet, asked once through `gh`. A commit not pushed yet keeps the post pending.
const PINNED = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/commit\/([0-9a-f]{7,40})$/
export async function defaultExists(url) {
  const m = PINNED.exec(String(url))
  if (!m) return false
  try { await execOut('gh', ['api', `repos/${m[1]}/${m[2]}/commits/${m[3]}`], 20_000); return true } catch { return false }
}

/** The two sources, { started: { name, gather }, ended: { name, gather } }, as context-river's discover takes them. */
export function plainSources(deps = {}) {
  const say = deps.log ?? say0
  const now = () => (deps.now ? deps.now() : new Date())
  return {
    started: {
      name: 'started',
      async gather(ctx) {
        try {
          const p = ctx?.payload
          if (p?.moment !== 'started') return []
          const post = startedPost({ ...p, at: p.at ?? now().toISOString() })
          if (!post) { say('a started moment with no title, superproject or session opens no post'); return [] }
          return [{ id: post.key, at: post.at, kind: 'working', data: { post } }]
        } catch (e) { say(`the started moment could not be read: ${msg(e)}`); return [] }
      },
    },
    ended: {
      name: 'ended',
      async gather(ctx) {
        try {
          const p = ctx?.payload
          if (p?.moment !== 'ended' || !p.session) return []
          const s = settingsOf(ctx)
          const repo = s.repo ?? (await (deps.originRepo ?? defaultOriginRepo)(ctx.workspace))
          if (!repo) { say('the workspace has no GitHub origin, so nothing can be proved and nothing was read'); return [] }
          const after = new Date(now().getTime() - s.lookbackDays * 86_400_000).toISOString()
          const rows = await (deps.history ?? defaultHistory)(ctx.workspace, after)
          return endedPosts(p, rows, { repo }).map((post) => ({ id: post.key, at: post.at, kind: 'shipped', data: { post } }))
        } catch (e) { say(`the landed lines could not be read: ${msg(e)}`); return [] }
      },
    },
  }
}

export function qualifies(item) {
  const post = item?.data?.post
  if (!post || typeof post !== 'object') return 'the item holds no post'
  if (!POSTED.includes(post.kind)) return `the post kind ${JSON.stringify(post.kind)} is not one this outlet posts`
  if (!post.text || !post.key || !post.at) return 'the post has no text, key or time'
  return true
}

export function proofsPinned(item) {
  const post = item?.data?.post
  if (post?.kind === 'working') return post.proofs?.length ? 'a working post carries no proof' : true
  if (!post?.proofs?.length) return 'a finished post needs a proof'
  const bad = post.proofs.find((p) => !PINNED.test(p.url))
  return bad ? `proof ${bad.ref ?? bad.n} is not a pinned commit: ${bad.url}` : true
}

const OUTLET_ONLY = ['project', 'session', 'adopt', 'lines']

/** The plain outlet. Every dependency is injectable: door, dncNames(workspaces), exists(url), history, originRepo, log, now, dry. */
export function makePlainOutlet(deps = {}) {
  const say = deps.log ?? say0
  const now = () => (deps.now ? deps.now() : new Date())
  return {
    name: OUTLET,
    sources: [...SOURCES],
    qualifies,
    gates: [proofsPinned],
    bundle: 'item',
    async publish(bundle, ctx) {
      const s = settingsOf(ctx)
      const failed = [], removed = []
      const keyOf = (item) => `${item.source}:${item.id}`
      const dry = deps.dry ?? (s.dryRun === true || process.env.PLUMABOOK_DRY_RUN === '1')
      let door = deps.door
      // Fail closed: with no do-not-contact list nothing is sent. Read once for the whole bundle.
      let blocked = null
      try { blocked = new Set((await (deps.dncNames ?? defaultDncNames)([ctx.workspace, ...(s.blockedWorkspaces ?? [])])).map(dncHash)) }
      catch (e) { blocked = null; say(`the do-not-contact list could not be read (${msg(e)})`) }
      // One post through the door. -> 'sent', or the reason it was not, which decides what happens to the item.
      const send = async (post) => {
        for (const k of OUTLET_ONLY) delete post[k]
        const r = await door.sendPost(post)
        if (r.result === 'created' || r.result === 'same') return 'sent'
        if (r.result === 'not-on') { say(`not-on: posting is off for this member, so ${post.key} was dropped and will not be sent later`); return 'not-on' }
        if (r.result === 'removed') { say(`${post.key} was removed in the app, so it is not sent again`); return 'gone' }
        if (r.result === 'problems') { say(`the app refused ${post.key}: ${r.problems.join('; ') || 'no reason given'}`); return 'gone' }
        say(`the app refused ${post.key} (${r.refused ?? 'no reason given'}), so it is not sent again`); return 'gone'
      }
      for (const [i, item] of bundle.items.entries()) {
        const key = keyOf(item)
        const post = { ...item.data.post }
        try {
          if (!blocked) { failed.push({ key, reason: 'the do-not-contact list could not be read, so the post was kept for the next run' }); continue }
          const lines = Array.isArray(post.lines) && post.lines.length ? post.lines : [post]
          const words = [post, ...lines].flatMap((p) => [p.text, p.caption ?? '', p.progress?.superproject ?? '', p.project ?? ''])
          if (dncProblems(words, blocked).length) { say(`${post.key} names a do-not-contact person, so it is never sent`); removed.push(key); continue }
          const broken = lines.map((p) => proofProblems({ kind: p.kind, text: p.text, caption: p.caption ?? '', proofs: p.proofs ?? [], links: p.links }, { doNotContact: [], recordNames: [] })).find((x) => x.length)
          if (broken) { say(`${post.key} breaks the proof rule (${broken.join('; ')}), so it is never sent`); removed.push(key); continue }
          if (dry) { for (const p of lines) say(`would post [${p.kind}] ${p.text}`); failed.push({ key, reason: 'dry run: nothing was sent' }); continue }
          door ??= makeDoor({ url: s.url ?? null, urlEnv: s.urlEnv, keyEnv: s.keyEnv, keyHeader: s.keyHeader, apiBase: s.apiBase ?? DEFAULT_API_BASE, member: s.member ?? null })
          // One post per session per superproject: every line folds into one post, under the key of this session's open
          // post when there is one, else under the newest line's own key.
          let one = post
          if (post.kind === 'shipped' && Array.isArray(post.lines) && post.lines.length) {
            let fold = post.key
            if (post.adopt === true && post.session) {
              const since = new Date(now().getTime() - s.lookbackDays * 86_400_000).toISOString()
              fold = adoptOpenKey(post, (await door.feedAndMe(since)).posts, { session: post.session }).key
            }
            const folded = foldLines(lines, { key: fold })
            if (folded.dropped.length) say(`${fold} holds the newest ${lines.length - folded.dropped.length} of ${lines.length} lines; ${folded.dropped.length} did not fit in one post and were left out`)
            one = folded.post
          }
          // Only the proofs the post carries are checked, so a line left out never holds it.
          let missing = null
          for (const p of one.proofs ?? []) if (!(await (deps.exists ?? defaultExists)(p.url))) { missing = p; break }
          if (missing) { failed.push({ key, reason: `proof ${missing.ref} was not found on GitHub yet, so the post was kept for the next run` }); continue }
          const posts = [one]
          let outcome = 'sent'
          for (const p of posts) { const o = await send({ ...p }); if (o !== 'sent') { outcome = o; if (o === 'not-on') break } }
          // not-on: the member said no, so the post is dropped, never held: holding it would publish this work once they say yes.
          // The runner's receipt says "removed" because context-river has no "dropped" outcome; the outlet's own log line
          // (send, above) is the true reason.
          if (outcome !== 'sent') removed.push(key)
        } catch (e) {
          failed.push({ key, reason: msg(e) })
          if (e?.dncUnset) {
            say(msg(e))
            for (const rest of bundle.items.slice(i + 1)) failed.push({ key: keyOf(rest), reason: 'the app\'s do-not-contact list is not set, so the post was kept for the next run' })
            break
          }
        }
      }
      return { ...(failed.length ? { failed } : {}), ...(removed.length ? { removed } : {}) }
    },
  }
}

// ---- install ----------------------------------------------------------------------------------------------------------

const ENV_NAME = /^[A-Z_][A-Z0-9_]*$/
const HEADER = /^[a-z0-9!#$%&'*+.^_`|~-]+$/i
// The range the river's package.json asks for this package: the version doing the install, read from its own package.json.
const OWN_RANGE = `^${JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version}`
const RIVER_RANGE = '^0.1.0'
const HEAD = '// Written by `plumabook-outlet install` (@supersuit/plumabook). Re-run the install to change it; edits here are replaced on the next install.\n'
export const INSTALLED = Object.freeze({
  'outlets/plumabook.mjs': `${HEAD}export { default } from '@supersuit/plumabook/outlet'\n`,
  'sources/started.mjs': `${HEAD}import { plainSources } from '@supersuit/plumabook/outlet'\n\nexport default plainSources().started\n`,
  'sources/ended.mjs': `${HEAD}import { plainSources } from '@supersuit/plumabook/outlet'\n\nexport default plainSources().ended\n`,
})

/** Writes the outlet, the two sources, the `plumabook` config block (merged: url, keyEnv, keyHeader, apiBase) and the two packages in .agents/river's
 * package.json (merged), and a .gitignore for node_modules when the folder has none. Never writes a secret: config names
 * the variable that holds the key. Throws on a url that is not https, a bad variable or header name, or a file the
 * company wrote itself in the outlet's place (unless `force`). -> { river, written: [paths], unchanged: [paths] } */
export function installOutlet({ workspace, url, keyEnv, keyHeader = 'authorization', apiBase = DEFAULT_API_BASE, write, read, exists, force = false, dryRun = false }) {
  if (!workspace) throw new Error('name the company workspace')
  let u
  try { u = new URL(String(url)) } catch { u = null }
  // A url can carry user:pass@; a refusal never repeats it.
  const shown = String(url ?? '').replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/?#@]*@/i, '$1***@')
  if (!u || u.protocol !== 'https:') throw new Error(`the app's url must be an https:// address, not ${JSON.stringify(shown)}`)
  if (u.username || u.password) throw new Error(`the app's url must not carry sign-in details, not ${JSON.stringify(shown)}`)
  if (!ENV_NAME.test(String(keyEnv ?? ''))) throw new Error(`the key variable must be an environment variable name like ACME_AGENT_KEY, not ${JSON.stringify(keyEnv ?? '')}`)
  const header = String(keyHeader || 'authorization').toLowerCase()
  if (!HEADER.test(header)) throw new Error(`the key header must be an HTTP header name, not ${JSON.stringify(keyHeader)}`)
  const base = apiBase ?? DEFAULT_API_BASE
  const baseProblem = apiBaseProblem(base)
  if (baseProblem) throw new Error(baseProblem)
  const river = join(workspace, '.agents', 'river')
  const at = (rel) => join(river, rel)
  const plan = []
  for (const [rel, text] of Object.entries(INSTALLED)) {
    const p = at(rel)
    const had = exists(p) ? read(p) : null
    if (had !== null && had !== text && !had.startsWith(HEAD) && !force) throw new Error(`${p} already holds an outlet or source this install did not write; move it, or install with --force`)
    plan.push([p, text, had])
  }
  const parse = (p) => {
    const t = exists(p) ? read(p) : null
    if (t === null) return {}
    try { const v = JSON.parse(t); if (v && typeof v === 'object' && !Array.isArray(v)) return v } catch { /* below */ }
    throw new Error(`${p} is not a JSON object, so it was left as it is and nothing was installed`)
  }
  const cfgPath = at('config.json'), pkgPath = at('package.json')
  const cfg = parse(cfgPath), pkg = parse(pkgPath)
  const { urlEnv: _drop, ...keep } = cfg.plumabook && typeof cfg.plumabook === 'object' ? cfg.plumabook : {}
  cfg.plumabook = { ...keep, url: `${u.origin}${u.pathname.replace(/\/+$/, '')}`, keyEnv, keyHeader: header, apiBase: base.replace(/\/+$/, '') }
  const deps = { ...(pkg.dependencies ?? {}) }
  deps['@supersuit/plumabook'] = OWN_RANGE
  deps['@supersuit/context-river'] ??= RIVER_RANGE
  const nextPkg = { name: pkg.name ?? 'company-river', private: true, type: 'module', ...pkg, dependencies: deps }
  plan.push([cfgPath, `${JSON.stringify(cfg, null, 2)}\n`, exists(cfgPath) ? read(cfgPath) : null])
  plan.push([pkgPath, `${JSON.stringify(nextPkg, null, 2)}\n`, exists(pkgPath) ? read(pkgPath) : null])
  const ignore = at('.gitignore')
  if (!exists(ignore)) plan.push([ignore, 'node_modules/\n', null])
  const written = [], unchanged = []
  for (const [p, text, had] of plan) {
    if (had === text) { unchanged.push(p); continue }
    if (!dryRun) write(p, text)
    written.push(p)
  }
  return { river, written, unchanged }
}

export default makePlainOutlet()
