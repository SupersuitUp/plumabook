import { describe, it, expect } from 'vitest'
import { bareHashProblems, isPinned, proofProblems } from '../src/proof'
const URL1 = 'https://github.com/Acme/widgets/commit/a6938303d'
const URL2 = 'https://github.com/Acme/widgets/pull/12'
const ok = { url: URL1, repo: 'widgets', ref: 'a6938303d' }
const ok2 = { url: URL2, repo: 'widgets', ref: '12' }
const ctx = { doNotContact: ['zed quill'], recordNames: ['red-team-an-artifact', '2026-11-25-refactorer'] }
const at = (text: string, words: string, url: string) => { const s = text.indexOf(words); return { start: s, end: s + words.length, url } }

describe('proofProblems', () => {
  it('passes a post whose linked words open a pinned proof', () => {
    const text = 'the gate reads it first'
    expect(proofProblems({ kind: 'shipped', text, caption: '', proofs: [ok], links: [at(text, 'the gate', URL1)] }, ctx)).toEqual([])
  })
  it('refuses a moving link as a proof', () => {
    const p = { url: 'https://github.com/Acme/widgets/blob/main/README.md', repo: 'widgets', ref: 'main' }
    expect(proofProblems({ kind: 'shipped', text: 'see it', caption: '', proofs: [p], links: [{ start: 0, end: 3, url: p.url }] }, ctx)[0]).toMatch(/pinned/)
  })
  it('refuses a superscript proof mark: marks are retired', () => {
    const text = 'the gate¹'
    expect(proofProblems({ kind: 'shipped', text, caption: '', proofs: [ok], links: [at(text, 'the gate', URL1)] }, ctx)).toContain('proof marks are retired: link the words instead')
  })
  it('refuses a link that is not https, and a range outside the words', () => {
    const text = 'the gate'
    expect(proofProblems({ kind: 'shipped', text, caption: '', proofs: [ok], links: [{ start: 0, end: 8, url: 'javascript:alert(1)' }, { start: 0, end: 8, url: URL1 }] }, ctx)).toContain('link 1 is not an https link')
    expect(proofProblems({ kind: 'shipped', text, caption: '', proofs: [ok], links: [{ start: 2, end: 99, url: URL1 }] }, ctx)).toContain('link 1 does not sit inside the words')
  })
  it('refuses a record name that is not inside a link to a proof, at every occurrence', () => {
    const text = 'the red-team-an-artifact skill and later red-team-an-artifact again'
    const first = at(text, 'red-team-an-artifact', URL1)
    expect(proofProblems({ kind: 'shipped', text, caption: '', proofs: [ok], links: [first] }, ctx)).toEqual(['names the record "red-team-an-artifact" outside a link to its proof'])
    const second = { start: text.lastIndexOf('red-team-an-artifact'), end: text.lastIndexOf('red-team-an-artifact') + 20, url: URL1 }
    expect(proofProblems({ kind: 'shipped', text, caption: '', proofs: [ok], links: [first, second] }, ctx)).toEqual([])
  })
  it('a record name inside a link to a page that is not a proof is still refused', () => {
    const text = 'the red-team-an-artifact skill'
    const r = proofProblems({ kind: 'shipped', text, caption: '', proofs: [ok], links: [at(text, 'the red-team-an-artifact skill', 'https://www.npmjs.com/package/x/v/1.0.0'), at(text, 'the', URL1)] }, ctx)
    expect(r).toContain('names the record "red-team-an-artifact" outside a link to its proof')
  })
  it('refuses a hash or issue number outside a link to a proof, and anywhere in the caption', () => {
    expect(proofProblems({ kind: 'shipped', text: 'fixed in a6938303d and #4895', caption: '', proofs: [ok], links: [{ start: 0, end: 5, url: URL1 }] }, ctx)).toEqual([
      'names "a6938303d" outside a link to its proof', 'names "#4895" outside a link to its proof',
    ])
    const text = 'fixed in a6938303d'
    expect(proofProblems({ kind: 'shipped', text, caption: '', proofs: [ok], links: [at(text, 'a6938303d', URL1)] }, ctx)).toEqual([])
    expect(proofProblems({ kind: 'shipped', text, caption: 'see #12', proofs: [ok], links: [at(text, 'a6938303d', URL1)] }, ctx)).toContain('the caption names "#12", and a caption carries no link')
  })
  it('a finished post must link its words to at least one proof', () => {
    expect(proofProblems({ kind: 'shipped', text: 'the gate is live', caption: '', proofs: [ok], links: [] }, ctx)).toContain('a finished post links its words to at least one proof')
    expect(proofProblems({ kind: 'shipped', text: 'the gate is live', caption: '', proofs: [] }, ctx)).toContain('a finished post needs at least one proof')
  })
  it('a dream needs two proofs, each linked', () => {
    const text = 'the gate and the funnel meet'
    expect(proofProblems({ kind: 'dream', text, caption: '', proofs: [ok], links: [at(text, 'the gate', URL1)] }, ctx)).toContain('a dream needs at least two proofs')
    expect(proofProblems({ kind: 'dream', text, caption: '', proofs: [ok, ok2], links: [at(text, 'the gate', URL1)] }, ctx)).toContain('a dream links every proof it carries')
    expect(proofProblems({ kind: 'dream', text, caption: '', proofs: [ok, ok2], links: [at(text, 'the gate', URL1), at(text, 'the funnel', URL2)] }, ctx)).toEqual([])
  })
  it('refuses a do-not-contact name', () => {
    expect(proofProblems({ kind: 'note', text: 'zed quill asked', caption: '', proofs: [] }, ctx)).toContain('names a do-not-contact person')
  })
  it('a working post and a note carry no proof', () => {
    expect(proofProblems({ kind: 'working', text: 'working on the invoice reminders', caption: '', proofs: [] }, ctx)).toEqual([])
    expect(proofProblems({ kind: 'working', text: 'working on it', caption: '', proofs: [ok] }, ctx)).toContain('a working post claims nothing done, so it carries no proof')
    expect(proofProblems({ kind: 'note', text: 'dreams are off for now', caption: '', proofs: [] }, ctx)).toEqual([])
  })
  it('isPinned names the fixed GitHub shapes only', () => {
    expect(isPinned(URL1)).toBe(true)
    expect(isPinned(URL2)).toBe(true)
    expect(isPinned('https://github.com/Acme/widgets/releases/tag/v1.2.0')).toBe(true)
    expect(isPinned('https://github.com/Acme/widgets/blob/main/x.md')).toBe(false)
  })
})

describe('bareHashProblems', () => {
  it('refuses bare hashes and issue numbers in words that carry no link', () => {
    expect(bareHashProblems('comment', 'nice work, see #4')).toEqual(['comment names "#4", and it carries no link'])
    expect(bareHashProblems('card line', 'gate for live stages')).toEqual([])
  })
})
