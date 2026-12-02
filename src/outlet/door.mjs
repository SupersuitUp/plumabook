// PlumaBook's agent door on a member's Mac: the only outlet code that talks to the app. Moved from a company's own river
// (its door.mjs), with two settings added: `url` (the app's address, written in config, beside `urlEnv` for an address
// kept in the environment) and `keyHeader` (the header the app reads its agent key from: `authorization` sends
// `Bearer <key>`, any other header sends the key as it is). The key travels only over https (http only to this machine)
// and is never put in a message, a log line or a return value. `apiBase` is where the app serves its doors
// (DEFAULT_API_BASE /api/plumabook; /api/feed in an app made from the continent template). `fetchImpl`, `env` and `readCred` are injected for tests.
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const HEADER = /^[a-z0-9!#$%&'*+.^_`|~-]+$/i

/** Where the app serves its PlumaBook doors. The Cofounders app serves them at /api/plumabook; an app made from the
 * continent template serves them at /api/feed. */
export const DEFAULT_API_BASE = '/api/plumabook'
/** Why an apiBase cannot be used, or null. It is a path on the app's own host: it starts with "/", names no scheme or
 * host ("//host" included), has no ".." segment, and holds only path characters (no query or fragment). */
export function apiBaseProblem(base) {
  if (typeof base !== 'string' || !base) return 'apiBase must be a path like /api/plumabook'
  if (!base.startsWith('/') || base.startsWith('//')) return `apiBase must be a path on the app's host starting with one "/", not ${JSON.stringify(base)}`
  if (!/^[A-Za-z0-9._~/-]+$/.test(base)) return `apiBase may hold only letters, digits, ".", "_", "~", "-" and "/", not ${JSON.stringify(base)}`
  if (base.split('/').some((seg) => seg === '..' || seg === '.')) return `apiBase must not hold a "." or ".." segment, not ${JSON.stringify(base)}`
  return null
}
const cleanBase = (base) => {
  const problem = apiBaseProblem(base)
  if (problem) throw new Error(problem)
  return base.replace(/\/+$/, '')
}

// A variable's value: the environment first, else the one line of ~/.agents/.env/credentials.env that names it.
function credential(name, { env, home = homedir(), read = readFileSync, exists = existsSync }) {
  if (env[name]) return env[name]
  const f = join(home, '.agents/.env/credentials.env')
  if (!exists(f)) return null
  const m = String(read(f, 'utf8')).match(new RegExp(`^${name}=(.*)$`, 'm'))
  return m ? m[1].trim().replace(/^["']|["']$/g, '') : null
}

// The app answers 503 (DNC_UNSET) to a post AND to an upload ticket while its do-not-contact list is not set: every later
// post would be refused the same way, so the caller stops the whole bundle at the first one.
export class DncUnset extends Error {
  constructor(what) { super(`the app's do-not-contact list is not set (503 to ${what}), so nothing more is sent this run`); this.dncUnset = true; this.status = 503 }
}

export function makeDoor({ env = process.env, fetchImpl = fetch, url = null, urlEnv = 'PLUMABOOK_URL', keyEnv = 'PLUMABOOK_AGENT_KEY', keyHeader = 'authorization', apiBase = DEFAULT_API_BASE, readCred, member = null } = {}) {
  const api = cleanBase(apiBase ?? DEFAULT_API_BASE)
  const header = String(keyHeader || 'authorization').toLowerCase()
  if (!HEADER.test(header)) throw new Error(`keyHeader must be an HTTP header name, not ${JSON.stringify(keyHeader)}`)
  const cred = (name) => (readCred ? readCred(name) ?? env[name] ?? null : credential(name, { env }))
  function base() {
    const raw = url || cred(urlEnv)
    const where = url ? 'the url setting' : urlEnv
    if (!raw) throw new Error(`${urlEnv} is not set on this machine and config names no url, so nothing was sent`)
    let u
    try { u = new URL(raw) } catch { u = null }
    const local = u && u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname)
    if (!u || !(u.protocol === 'https:' || local)) throw new Error(`${where} must be an https:// address (http:// only for localhost), so nothing was sent`)
    return String(raw).replace(/\/+$/, '')
  }
  async function call(path, init = {}) {
    const target = `${base()}${path}`
    const key = cred(keyEnv)
    if (!key) throw new Error(`${keyEnv} is not set on this machine, so nothing was sent`)
    const headers = { [header]: header === 'authorization' ? `Bearer ${key}` : key, ...(init.body ? { 'content-type': 'application/json' } : {}) }
    const res = await fetchImpl(target, { ...init, headers, signal: AbortSignal.timeout(30_000) })
    let body = null
    try { body = await res.json() } catch { body = null }
    return { status: res.status, body }
  }
  return {
    base,
    // The ONE place a post's body is shaped. A 409 is read by its refusal: `removed` (the key is taken down forever),
    // `not-on` (this member's posting is off: the post is fine and must not be called removed), and any other refusal
    // (`not-yours`, `kind-off`) by its own word.
    async sendPost(post) {
      const { status, body: answer } = await call(`${api}/agent/posts`, { method: 'POST', body: JSON.stringify({ post }) })
      if (status === 201) return { result: 'created', key: answer?.key }
      if (status === 200) return { result: 'same' }
      if (status === 409) {
        const refused = typeof answer?.refused === 'string' ? answer.refused : null
        if (refused === 'not-on') return { result: 'not-on' }
        if (refused === 'removed' || refused === null) return { result: 'removed' }
        return { result: 'refused', refused }
      }
      if (status === 422) return { result: 'problems', problems: Array.isArray(answer?.problems) ? answer.problems : [] }
      if (status === 503) throw new DncUnset('a post')
      throw new Error(`the app answered ${status} to a post`)
    },
    // A media file: a ticket from the app ({ name, type: 'image' | 'video', size }) answers { path, url, headers }, and the
    // bytes go by a signed PUT with EXACTLY the headers the ticket gave (no agent key goes to the storage host). -> { path }.
    async uploadFile({ name, type, bytes }) {
      if (type !== 'image' && type !== 'video') throw new Error(`an upload is an image or a video, not ${type}`)
      const { status, body } = await call(`${api}/agent/upload`, { method: 'POST', body: JSON.stringify({ name, type, size: bytes.length }) })
      if (status === 503) throw new DncUnset('an upload ticket')
      if (status !== 200 || !body?.url || !body?.path) throw new Error(`the app answered ${status} to an upload ticket`)
      const headers = body.headers && typeof body.headers === 'object' ? { ...body.headers } : {}
      const res = await fetchImpl(body.url, { method: 'PUT', headers, body: bytes, signal: AbortSignal.timeout(10 * 60_000) })
      if (res.status >= 300) throw new Error(`the storage answered ${res.status} to an upload`)
      return { path: body.path }
    },
    // Every post this member may see since a time ({ me, posts }), each marked `own` when that can be told, with each
    // working post's `progress` and `removed` as the agent GET answers them.
    async feedAndMe(since) {
      const { status, body } = await call(`${api}/agent/posts?since=${encodeURIComponent(since)}`)
      if (status !== 200) throw new Error(`the app answered ${status} to a read of the feed`)
      const list = Array.isArray(body) ? body : Array.isArray(body?.posts) ? body.posts : []
      const me = typeof body?.me === 'string' && body.me ? body.me : member
      return { me: me ?? null, posts: list.map((p) => ({ ...p, own: typeof p.own === 'boolean' ? p.own : p.author === undefined ? true : me ? p.author === me : undefined })) }
    },
    async feed(since) { return (await this.feedAndMe(since)).posts },
    async mine(since) { return (await this.feed(since)).filter((p) => p.own === true) },
    // A reaction and or a comment on another Pluma's post. 200 { same } and 409 already-engaged are both done.
    async engage({ key, reaction, comment }) {
      const { status, body } = await call(`${api}/agent/engage`, { method: 'POST', body: JSON.stringify({ key, ...(reaction ? { reaction } : {}), ...(comment ? { comment } : {}) }) })
      if (status === 200 && body?.same) return { result: 'same' }
      if (status === 200 || status === 201) return { result: 'done' }
      if (status === 409 && body?.refused === 'already-engaged') return { result: 'done', already: true }
      throw new Error(`the app answered ${status} to an engagement`)
    },
    async kinds() {
      try {
        const { status, body } = await call(`${api}/kinds`)
        return status === 200 ? (body?.kinds ?? body ?? {}) : {}
      } catch { return {} }
    },
    async setKind(kind, on) {
      const { status } = await call(`${api}/kinds`, { method: 'POST', body: JSON.stringify({ kind, on }) })
      if (status >= 300) throw new Error(`the app answered ${status} to a kind switch`)
    },
  }
}
