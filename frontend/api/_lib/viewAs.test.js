// Super Admin views: what is read-only, and what stays blocked even with "Allow changes".
import { describe, expect, it } from 'vitest'
import { blockReason, isReadOnly } from './viewAs.js'

const view = (mode) => ({ kind: 'view_as', mode })
describe('view-as rules', () => {
  it('module and read-only views are read-only; write mode and sandbox are not', () => {
    expect(isReadOnly({ kind: 'module', mode: 'live_readonly' })).toBe(true)
    expect(isReadOnly(view('readonly'))).toBe(true)
    expect(isReadOnly(view('write'))).toBe(false)
    expect(isReadOnly({ kind: 'sandbox', mode: 'sandbox' })).toBe(false)
  })
  it('never blocks a read', () => {
    expect(blockReason(view('write'), 'GET', '/api/profile')).toBeNull()
  })
  it('blocks password, email and phone changes and account deletion even in write mode and the sandbox', () => {
    for (const scope of [view('write'), { kind: 'sandbox' }]) {
      expect(blockReason(scope, 'POST', '/api/auth/change-password')).toMatch(/Passwords/)
      expect(blockReason(scope, 'PATCH', '/api/profile')).toMatch(/emails/)
      expect(blockReason(scope, 'POST', '/api/profile/email-change')).toMatch(/emails/)
      expect(blockReason(scope, 'DELETE', '/api/employees/6b10e99e9417c347a585240a')).toMatch(/deleted/)
    }
  })
  it('blocks payment checks, messages to the real person and XP in write mode, but not in the sandbox', () => {
    const w = view('write')
    expect(blockReason(w, 'POST', '/api/booking-flow', { action: 'ownerVerifyPayment' })).toMatch(/Payment/)
    expect(blockReason(w, 'POST', '/api/payments/6b10e99e9417c347a585240a/review')).toMatch(/Payment/)
    expect(blockReason(w, 'POST', '/api/send-appointment-sms')).toMatch(/message/)
    expect(blockReason(w, 'POST', '/api/game-progress/complete')).toMatch(/XP/)
    expect(blockReason(w, 'POST', '/api/booking-flow', { action: 'guardianCancel' })).toBeNull()
    expect(blockReason({ kind: 'sandbox' }, 'POST', '/api/booking-flow', { action: 'ownerVerifyPayment' })).toBeNull()
  })
})
