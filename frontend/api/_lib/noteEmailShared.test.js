import { describe, it, expect, vi } from 'vitest'
import { buildShareEmail, hashToken, newLinkToken, linkExpiry, sendShareEmail } from './noteEmailShared.js'

const base = { guardianName: 'Maria Briones', patientName: 'Ejayy Briones', therapistName: 'Edward Briones', sessionDate: '2026-12-06', summary: 'Did well on focus games.' }

describe('share email', () => {
  it('secure link mode has the button and no clinical text', () => {
    const m = buildShareEmail({ ...base, mode: 'link', link: 'https://x.test/notes?note=1&t=abc', sections: { subjective: 'SECRET TEXT' } })
    expect(m.subject).toBe('A new session note is available for Ejayy')
    expect(m.html).toContain('Read the note in TherapyPro')
    expect(m.html).toContain('The link works for 7 days.')
    expect(m.html).toContain('Signed by Edward Briones, Therapist')
    expect(m.html).toContain('Did well on focus games.')
    expect(m.html + m.plain).not.toContain('SECRET TEXT')
  })
  it('text mode includes only the ticked sections', () => {
    const m = buildShareEmail({ ...base, mode: 'text', sections: { subjective: 'Tired but happy', plan: 'Weekly sessions' } })
    expect(m.html).toContain('Tired but happy')
    expect(m.html).toContain('Weekly sessions')
    expect(m.html).not.toContain('Assessment')
    expect(m.html).toContain('Only the sections your therapist shared are included.')
    expect(m.html).not.toContain('Read the note in TherapyPro')
  })
  it('escapes html in the shared text', () => {
    const m = buildShareEmail({ ...base, mode: 'text', sections: { plan: '<script>x</script>' } })
    expect(m.html).not.toContain('<script>')
  })
  it('hashes tokens and expires in 7 days', () => {
    const t = newLinkToken()
    expect(t).toHaveLength(64)
    expect(hashToken(t)).not.toBe(t)
    expect(hashToken(t)).toBe(hashToken(t))
    const now = new Date('2026-12-06T00:00:00Z')
    expect(linkExpiry(now).toISOString()).toBe('2026-12-13T00:00:00.000Z')
  })
  it('retries a failing send and then gives up', async () => {
    const send = vi.fn().mockRejectedValueOnce(new Error('net')).mockResolvedValue({})
    expect((await sendShareEmail({ ...base, mode: 'link', link: 'x' }, { to: 'a@b.co' }, send, [1, 1])).ok).toBe(true)
    expect(send).toHaveBeenCalledTimes(2)
    const bad = vi.fn().mockRejectedValue(new Error('down'))
    const r = await sendShareEmail({ ...base, mode: 'link', link: 'x' }, { to: 'a@b.co' }, bad, [1, 1])
    expect(r.ok).toBe(false); expect(bad).toHaveBeenCalledTimes(3)
  })
})
