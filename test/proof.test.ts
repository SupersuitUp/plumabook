import { describe, it, expect } from 'vitest'
import { bareHashProblems, proofProblems } from '../src/proof'
const ok = { url: 'https://github.com/Acme/widgets/commit/a6938303d', repo: 'supersuit-dev', ref: 'a6938303d' }
const ctx = { doNotContact: ['zed quill'], recordNames: ['red-team-an-artifact', '2026-11-25-refactorer'] }

describe('proofProblems', () => {
  it('passes a post whose every mark has a pinned proof', () => {
    expect(proofProblems({ kind: 'shipped', text: 'a panel reads it first¹.', caption: '', proofs: [{ n: 1, ...ok }] }, ctx)).toEqual([])
  })
  it('refuses a moving link', () => {
    const p = { n: 1, url: 'https://github.com/Acme/widgets/blob/main/README.md', repo: 'supersuit-dev', ref: 'main' }
    expect(proofProblems({ kind: 'shipped', text: 'see¹', caption: '', proofs: [p] }, ctx)[0]).toMatch(/pinned/)
  })
  it('refuses a mark with no proof', () => {
    expect(proofProblems({ kind: 'shipped', text: 'a¹ and b²', caption: '', proofs: [{ n: 1, ...ok }] }, ctx)[0]).toMatch(/mark 2/)
  })
  it('refuses a named record beside no mark', () => {
    expect(proofProblems({ kind: 'shipped', text: 'the red-team-an-artifact skill landed', caption: '', proofs: [] }, ctx)[0]).toMatch(/red-team-an-artifact/)
  })
  it('refuses a commit hash or issue number in the text beside no mark', () => {
    // The finished-post proof rule now applies (0.2.0): proofs: [] adds 'a finished post needs at least one proof'.
    expect(proofProblems({ kind: 'shipped', text: 'fixed in a6938303d and #4895', caption: '', proofs: [] }, ctx).length).toBe(3)
  })
  it('refuses a do-not-contact name', () => {
    expect(proofProblems({ kind: 'dream', text: 'zed quill asked¹ and we built²', caption: '', proofs: [{ n: 1, ...ok }, { n: 2, ...ok }] }, ctx)[0]).toMatch(/do-not-contact/)
  })
  it('refuses a dream with fewer than two proofs', () => {
    expect(proofProblems({ kind: 'dream', text: 'one thing¹', caption: '', proofs: [{ n: 1, ...ok }] }, ctx)[0]).toMatch(/two/)
  })
  it('checks every occurrence of a record name, not only the first', () => {
    const t = 'the red-team-an-artifact skill¹ and later red-team-an-artifact again'
    expect(proofProblems({ kind: 'shipped', text: t, caption: '', proofs: [{ n: 1, ...ok }] }, ctx)).toHaveLength(1)
    expect(proofProblems({ kind: 'shipped', text: 'red-team-an-artifact¹ and red-team-an-artifact²', caption: '', proofs: [{ n: 1, ...ok }, { n: 2, ...ok }] }, ctx)).toEqual([])
  })
  it('a hash needs a digit and is read in any case; plain long words are not hashes', () => {
    // The finished-post proof rule now applies (0.2.0): proofs: [] adds 'a finished post needs at least one proof'.
    expect(proofProblems({ kind: 'shipped', text: 'fixed in A6938303D', caption: '', proofs: [] }, ctx)).toHaveLength(2)
    // The finished-post proof rule now applies (0.2.0): the only problem left is the missing proof, not a hash.
    expect(proofProblems({ kind: 'shipped', text: 'a decaded defaced facade', caption: '', proofs: [] }, ctx)).toEqual(['a finished post needs at least one proof'])
  })
  it('bare hashes and issue numbers in a card or a comment are refused (no mark can sit beside them)', () => {
    expect(bareHashProblems('card line', 'gate for a6938303d and #12')).toHaveLength(2)
    expect(bareHashProblems('comment', 'nice work, see #4')).toHaveLength(1)
    expect(bareHashProblems('card line', 'gate for live stages')).toEqual([])
  })
  it('a finished post with no proof is refused', () => {
    expect(proofProblems({ kind: 'shipped', text: 'the gate is live', caption: '', proofs: [] }, ctx)).toContain('a finished post needs at least one proof')
  })
  it('a working post carries no proof, and passes with none', () => {
    expect(proofProblems({ kind: 'working', text: 'working on the invoice reminders. the overdue list is the first piece.', caption: '', proofs: [] }, ctx)).toEqual([])
    expect(proofProblems({ kind: 'working', text: 'working on it¹', caption: '', proofs: [{ n: 1, ...ok }] }, ctx)).toContain('a working post claims nothing done, so it carries no proof')
  })
  it('a note still carries no proof', () => {
    expect(proofProblems({ kind: 'note', text: 'dreams are off for now', caption: '', proofs: [] }, ctx)).toEqual([])
  })
  it('a working post still refuses a do-not-contact name', () => {
    expect(proofProblems({ kind: 'working', text: 'working with zed quill on it', caption: '', proofs: [] }, ctx)).toContain('names a do-not-contact person')
  })
})
