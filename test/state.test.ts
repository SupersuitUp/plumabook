import { describe, it, expect } from 'vitest'
import { postState, PAUSED_AFTER_MS } from '../src/state'
const started = '2026-12-01T14:14:00.000Z'
const p = { progress: { state: 'in-progress' as const, startedAt: started, superproject: 'invoice-reminders', session: 's1' } }
describe('postState', () => {
  it('a post with no progress is done', () => { expect(postState({}, new Date(started))).toBe('done') })
  it('in progress until 4 hours have passed with no update', () => {
    expect(postState(p, new Date(Date.parse(started) + PAUSED_AFTER_MS - 1))).toBe('in-progress')
  })
  it('paused at 4 hours, never a flag', () => {
    expect(postState(p, new Date(Date.parse(started) + PAUSED_AFTER_MS))).toBe('paused')
  })
  it('a clock behind the start still reads in progress', () => {
    expect(postState(p, new Date(Date.parse(started) - 60_000))).toBe('in-progress')
  })
  it('the paused window is exactly four hours', () => { expect(PAUSED_AFTER_MS).toBe(4 * 60 * 60 * 1000) })
})
