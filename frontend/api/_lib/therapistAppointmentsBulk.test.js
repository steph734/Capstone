import { describe, it, expect } from 'vitest'
import { bulkDelete, bulkRestore } from './therapistAppointments.js'

describe('bulk appointment actions (checks before any database work)', () => {
  it('refuses a wrong or missing confirmation word', async () => {
    for (const c of ['delete', 'Delete', '', undefined, 'DELETE ']) {
      await expect(bulkDelete({}, {}, ['a'.repeat(24)], c)).rejects.toMatchObject({ status: 400, code: 'CONFIRM' })
    }
  })
  it('refuses an empty list and a list over 100', async () => {
    await expect(bulkRestore({}, {}, [])).rejects.toMatchObject({ code: 'NO_APPOINTMENTS' })
    await expect(bulkDelete({}, {}, undefined, 'DELETE')).rejects.toMatchObject({ code: 'NO_APPOINTMENTS' })
    await expect(bulkRestore({}, {}, Array.from({ length: 101 }, (_, i) => String(i)))).rejects.toMatchObject({ code: 'TOO_MANY' })
  })
  it('reports unknown ids as failures and keeps going', async () => {
    const out = await bulkRestore({}, { _id: 'e' }, ['nope', 'also-nope'])
    expect(out.ok).toEqual([])
    expect(out.failed.map((f) => f.code)).toEqual(['NOT_FOUND', 'NOT_FOUND'])
  })
  it('never deletes an id that is not a valid appointment id', async () => {
    const out = await bulkDelete({}, { _id: 'e' }, ['nope'], 'DELETE')
    expect(out.ok).toEqual([])
    expect(out.failed[0].code).toBe('NOT_FOUND')
  })
})
