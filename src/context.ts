// What the proof rule needs beyond the post (proof.ts): the records a Pluma says it named, which only ever makes the check
// stricter. The people a founder must never name are not here: dnc.ts checks those against hashes, never names.
export function proofContext(named: unknown): { doNotContact: string[]; recordNames: string[] } {
  const list = (v: string[]) => [...new Set(v.map((s) => s.trim()).filter(Boolean))]
  return { doNotContact: [], recordNames: Array.isArray(named) ? list(named.filter((n): n is string => typeof n === 'string' && n.length <= 120).slice(0, 50)) : [] }
}
