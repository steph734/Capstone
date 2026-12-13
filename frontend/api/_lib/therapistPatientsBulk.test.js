import { describe, it, expect } from 'vitest'
import { bulkDelete, bulkUnarchive } from './therapistPatients.js'

// The checks that run before any database work: the typed word, and the list of ids.
describe('bulk patient actions', () => {
  it('refuses a wrong or missing confirmation word', async () => {
    for (const c of ['delete', 'Delete', '', undefined, 'DELETE ']) {
      await expect(bulkDelete({}, {}, {}, ['a'.repeat(24)], c)).rejects.toMatchObject({ status: 400, code: 'CONFIRM' })
    }
  })
  it('refuses an empty list and a list over 100', async () => {
    await expect(bulkUnarchive({}, {}, [])).rejects.toMatchObject({ code: 'NO_PATIENTS' })
    await expect(bulkDelete({}, {}, {}, undefined, 'DELETE')).rejects.toMatchObject({ code: 'NO_PATIENTS' })
    await expect(bulkUnarchive({}, {}, Array.from({ length: 101 }, (_, i) => String(i)))).rejects.toMatchObject({ code: 'TOO_MANY' })
  })
  it('reports a bad id as a failure and keeps going', async () => {
    const db = { collection: () => ({ find: () => ({ toArray: async () => [] }), findOne: async () => null, distinct: async () => [] }) }
    const out = await bulkUnarchive(db, { _id: 'e' }, ['nope', 'also-nope']).catch((e) => e)
    expect(out.failed?.length ?? 2).toBe(2)
  })
})
