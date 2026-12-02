import { DNC_UNSET, dncProblems, dncSet } from './dnc.js'
import { bareHashProblems } from './proof.js'

// The gate on words a machine writes as a member (a post, a card, a comment, a reply through an agent verb): the
// do-not-contact list first (unset is 503, a listed name 422), then no bare commit or issue number. Null when clean.
// `env` is where PLUMABOOK_DNC_HASHES is read, process.env unless the app says otherwise.
export function wordsRefusal(texts: string[], opts: { bare?: string; env?: Record<string, string | undefined> } = {}): { status: 422 | 503; problems: string[] } | null {
  const set = dncSet(opts.env)
  if (!set) return { status: 503, problems: [DNC_UNSET] }
  const dnc = dncProblems(texts, set)
  if (dnc.length) return { status: 422, problems: [...new Set(dnc)] }
  const bare = opts.bare ? texts.flatMap((t) => bareHashProblems(opts.bare as string, t)) : []
  return bare.length ? { status: 422, problems: bare } : null
}
