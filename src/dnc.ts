import { createHash } from 'node:crypto'

// THE DO-NOT-CONTACT CHECK. The app keeps no names. The owners put PLUMABOOK_DNC_HASHES in the app's settings: a comma
// list of the sha256 (hex) of each name, normalized as normalizeName does, a full name or a single first or last name as
// the owners choose. A text is checked by hashing every window of one, two and three of its words against that list. With
// the list unset or empty nothing is posted (the doors answer 503): a check that cannot run must not pass. dncHash(name)
// gives a hash, so the list is built without the names being stored anywhere. A machine-side copy of this check must
// hash exactly as this does, so keep a parity test beside any such copy.
export const DNC_UNSET = 'the do-not-contact list is not set, so nothing is posted'

// The superscripts go before NFKC because NFKC turns ¹ into a plain 1, which glued a proof mark to the name before it:
// "Zed Quill¹" read as "zed quill1" and a listed "zed quill" passed.
const SCRIPT_DIGITS = /[\u00B2\u00B3\u00B9\u2070\u2074-\u2079\u2080-\u2089]+/gu
/** For list entries and texts alike: superscript and subscript digits (proof marks, ¹ to ⁹) a break first, then composed to
 * NFKC, accents stripped (NFD, then the marks removed), lowercase, and every character that is not a letter or a digit
 * (apostrophes of any kind and hyphens too) a break, collapsed to single spaces. */
export const normalizeName = (s: string): string => s.replace(SCRIPT_DIGITS, ' ').normalize('NFKC').normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
export const dncHash = (name: string): string => createHash('sha256').update(normalizeName(name)).digest('hex')

/** The list as a set of hashes, or null when it is unset, empty or holds no valid hash. */
export function dncSet(env: Record<string, string | undefined> = process.env): Set<string> | null {
  const hashes = (env.PLUMABOOK_DNC_HASHES ?? '').split(',').map((h) => h.trim().toLowerCase()).filter((h) => /^[0-9a-f]{64}$/.test(h))
  return hashes.length ? new Set(hashes) : null
}

/** One problem for each text that names a listed person. */
// A single word right after a possessive ("dana's mac" normalizes to "dana s mac", "my mac") is a thing someone owns,
// never the person (a listed "mac" refused "picture made on dana's mac"). A name of two or more words
// is still checked there, and a single word everywhere else.
const OWNED_AFTER: ReadonlySet<string> = new Set(['s', 'my', 'your', 'his', 'her', 'our', 'their', 'its'])

export function dncProblems(texts: string[], set: Set<string>): string[] {
  const out: string[] = []
  for (const t of texts) {
    const words = normalizeName(t).split(' ').filter(Boolean)
    let hit = false
    for (let i = 0; i < words.length && !hit; i++) for (let n = 1; n <= 3 && i + n <= words.length; n++) {
      if (n === 1 && i > 0 && OWNED_AFTER.has(words[i - 1])) continue
      if (set.has(createHash('sha256').update(words.slice(i, i + n).join(' ')).digest('hex'))) { hit = true; break }
    }
    if (hit) out.push('names a do-not-contact person')
  }
  return out
}
