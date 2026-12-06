// (run with:  npx vitest run api/_lib/clinicServices.test.js)
import { describe, expect, it } from 'vitest'
import { listClinicServices, SERVICE_SEED, SLUG_TO_MODE } from './clinicServices.js'
import { SESSION_MODES } from '../../src/data/sessionModes.js'

function fakeDb({ services = [], employees = [] } = {}) {
  const writes = []
  return {
    writes,
    collection: (name) => ({
      countDocuments: async () => services.length,
      bulkWrite: async (ops) => { writes.push(...ops); for (const o of ops) services.push(o.updateOne.update.$setOnInsert) },
      find: (q) => ({ sort: () => ({ toArray: async () => services.filter((s) => s.enabled !== false).sort((a, b) => a.order - b.order) }), toArray: async () => employees }),
    }),
  }
}
const ot = { position: 'Occupational Therapist' }
const slp = { specialty: 'Speech-Language Pathologist' }

describe('clinic services', () => {
  it('saves the four seed services once when the collection is empty', async () => {
    const db = fakeDb({ employees: [ot, slp, { position: 'Physical Therapist' }, { position: 'Child Psychologist' }] })
    const out = await listClinicServices(db)
    expect(db.writes).toHaveLength(4)
    expect(out.map((s) => s.slug)).toEqual(['cognitive', 'speech-language', 'physical', 'occupational'])
  })
  it('does not seed again when services already exist', async () => {
    const db = fakeDb({ services: SERVICE_SEED.map((s) => ({ ...s, enabled: true })), employees: [ot] })
    await listClinicServices(db)
    expect(db.writes).toHaveLength(0)
  })
  it('only shows a service that has at least one active therapist', async () => {
    const db = fakeDb({ services: SERVICE_SEED.map((s) => ({ ...s, enabled: true })), employees: [ot, slp] })
    expect((await listClinicServices(db)).map((s) => s.slug)).toEqual(['speech-language', 'occupational'])
  })
  it('hides a service the Owner switched off', async () => {
    const services = SERVICE_SEED.map((s) => ({ ...s, enabled: s.slug !== 'occupational' }))
    expect((await listClinicServices(fakeDb({ services, employees: [ot, slp] }))).map((s) => s.slug)).toEqual(['speech-language'])
  })
  it('every slug maps to a service the booking page can preselect', () => {
    for (const s of SERVICE_SEED) expect(SESSION_MODES.map((m) => m.id)).toContain(SLUG_TO_MODE[s.slug])
  })
})
