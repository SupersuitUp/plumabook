import { createHash } from 'node:crypto'
import { dncHash, dncProblems, dncSet, normalizeName } from '../src/dnc'

// Invented names. The app keeps hashes only; the owners build the list with dncHash(name).
const h = (s: string) => createHash('sha256').update(s).digest('hex')
const env = (...names: string[]) => ({ PLUMABOOK_DNC_HASHES: names.map(dncHash).join(',') })

it('normalizes a name: accents stripped, lowercase, anything that is not a letter or digit (apostrophes and hyphens too) a break', () => {
  expect(normalizeName('  Zed   QUILL ')).toBe('zed quill')
  expect(normalizeName('Zed, Quill.')).toBe('zed quill')
  expect(normalizeName('Zed-Quill')).toBe('zed quill')
  expect(normalizeName('O\u2019Brien')).toBe(normalizeName("O'Brien"))
  expect(normalizeName('Jose\u0301')).toBe(normalizeName('Jos\u00e9'))
  expect(normalizeName('Jos\u00e9')).toBe('jose')
  expect(dncHash('Zed Quill')).toBe(h('zed quill'))
})
it('the list is the set of valid hashes; unset or empty is null, so nothing is posted', () => {
  expect(dncSet({})).toBeNull()
  expect(dncSet({ PLUMABOOK_DNC_HASHES: ' , ' })).toBeNull()
  expect(dncSet({ PLUMABOOK_DNC_HASHES: 'nothex,zz' })).toBeNull()
  expect(dncSet(env('zed quill'))?.size).toBe(1)
  expect(dncSet({ PLUMABOOK_DNC_HASHES: dncHash('a b').toUpperCase() })?.has(dncHash('a b'))).toBe(true)
})
it('a two-word name in the text refuses, whatever the case or punctuation around it', () => {
  const set = dncSet(env('zed quill'))!
  expect(dncProblems(['we met Zed Quill today'], set)).toHaveLength(1)
  expect(dncProblems(['"ZED  QUILL," said'], set)).toHaveLength(1)
})
it('a single-word name refuses, and so does a name of three words', () => {
  expect(dncProblems(['thanks Zed!'], dncSet(env('zed'))!)).toHaveLength(1)
  expect(dncProblems(['with Ann Marie Quill here'], dncSet(env('ann marie quill'))!)).toHaveLength(1)
})
it('a clean text passes, and a name only partly there does not match', () => {
  const set = dncSet(env('zed quill', 'mara'))!
  expect(dncProblems(['the gate landed, a panel reads it first', 'zed alone, and quill alone'], set)).toEqual([])
  expect(dncProblems(['maraschino cherries'], set)).toEqual([])
})

it('a listed name is found through apostrophes of any kind, hyphens, accents and composed or decomposed letters', () => {
  const hit = (listed: string, text: string) => dncProblems([text], dncSet(env(listed))!).length
  expect(hit('Ron', "Ron's idea")).toBe(1)
  expect(hit('Ron', 'Ron\u2019s idea')).toBe(1)
  expect(hit("Ron's", 'Ron\u2019s idea')).toBe(1)
  expect(hit('Zed Quill', 'met Zed-Quill today')).toBe(1)
  expect(hit('Zed-Quill', 'met zed quill today')).toBe(1)
  expect(hit("O\u2019Brien", "O'Brien called")).toBe(1)
  expect(hit("O'Brien", "O\u2019Brien called")).toBe(1)
  expect(hit('Jos\u00e9', 'thanks Jose\u0301!')).toBe(1)
  expect(hit('Jose', 'thanks Jos\u00e9!')).toBe(1)
  expect(hit('Ron', 'the iron gate, a front, throne')).toBe(0)
})

// Guards against a false refusal: a listed single word that is also a thing people own ("mac") must not refuse "picture made on dana's mac".
// A one-word window right after a possessive ('s, s', my, your, his, her, our, their, its) is the owned thing, not the
// person. A name of two or more words still refuses there, and the single word refuses anywhere else.
it('a single listed word after a possessive is the owned thing; elsewhere, and a full name anywhere, still refuse', () => {
  const hit = (listed: string[], text: string) => dncProblems([text], dncSet(env(...listed))!).length
  for (const t of ["picture made on dana's mac", 'set up on my Mac', 'her mac slept', 'Dana\u2019s Mac'])
    expect(hit(['mac'], t)).toBe(0)
  for (const t of ['Mac called about the pilot', 'talked with Mac today', "Mac's idea", "dana's mac and Mac said hi"])
    expect(hit(['mac'], t)).toBe(1)
  expect(hit(['zed quill'], "dana's Zed Quill")).toBe(1)
})

// A proof mark is a superscript digit (proof.ts: ¹ to ⁹, one per proof, so ¹² is two marks side by side). NFKC turns a
// superscript into a plain digit, so a mark glued to a name used to make one word ("Quill¹" read as "quill1") and the
// listed name passed. A mark is a break, like any punctuation, in the text and in a list entry alike.
it('a listed name written right before a proof mark refuses, whatever the mark', () => {
  const hit = (listed: string, text: string) => dncProblems([text], dncSet(env(listed))!).length
  for (const mark of ['¹', '²', '³', '⁴', '⁵', '⁶', '⁷', '⁸', '⁹', '¹²', '³⁴⁵']) {
    expect(hit('Zed Quill', `met Zed Quill${mark} today`)).toBe(1)
    expect(hit('Zed Quill', `met Zed Quill${mark}`)).toBe(1)
    expect(hit('Zed Quill', `met Zed Quill${mark}, then left`)).toBe(1)
    expect(hit('Zed Quill', `met Zed Quill's${mark} desk`)).toBe(1)
    expect(hit('Zed', `thanks Zed${mark}!`)).toBe(1)
    expect(hit('Ann Marie Quill', `with Ann Marie Quill${mark} here`)).toBe(1)
  }
  expect(hit('Zed Quill', 'Zed¹ Quill² shipped it')).toBe(1)
  expect(normalizeName('Zed Quill¹²')).toBe('zed quill')
  expect(normalizeName('Zed Quill₁')).toBe('zed quill')
})
it('a proof mark after a possessive thing still does not refuse a single listed word', () => {
  expect(dncProblems(["picture made on dana's mac¹"], dncSet(env('mac'))!)).toEqual([])
  expect(dncProblems(['the gate landed¹ and the panel reads it²'], dncSet(env('zed quill', 'mara'))!)).toEqual([])
})
