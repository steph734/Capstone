// (run with:  npx vitest run api/_lib/platformPaymentMethods.test.js)
import { describe, expect, it } from 'vitest'
import { listPlatformMethods, enabledPlatformMethods } from './platformPaymentMethods.js'

const dbWith = (rows) => ({ collection: (name) => ({ find: () => ({ toArray: async () => { if (name !== 'platform_payment_methods') throw new Error(`read ${name}`); return rows } }) }) })

describe('TherapyPro platform payment methods', () => {
  it('reads only the platform collection, never the clinic payment_methods', async () => {
    await expect(enabledPlatformMethods(dbWith([]))).resolves.toHaveLength(2) // would throw if it read another collection
  })
  it('offers GCash and Maya, with the API method name the proof rules use', async () => {
    const m = await enabledPlatformMethods(dbWith([]))
    expect(m.map((x) => [x.type, x.apiMethod])).toEqual([['gcash', 'gcash'], ['maya', 'paymaya']])
    expect(m.every((x) => x.qrUrl)).toBe(true)
  })
  it('uses the Super Admin QR and masked account name once saved, and hides a disabled method', async () => {
    const rows = [{ type: 'gcash', qr_image_url: 'https://cdn.test/platform-gcash.png', account_name_masked: 'TH*****PRO', enabled: true }, { type: 'maya', enabled: false }]
    const m = await enabledPlatformMethods(dbWith(rows))
    expect(m).toEqual([{ type: 'gcash', label: 'GCash', apiMethod: 'gcash', qrUrl: 'https://cdn.test/platform-gcash.png', accountName: 'TH*****PRO' }])
    expect((await listPlatformMethods(dbWith(rows))).find((x) => x.type === 'maya').enabled).toBe(false)
  })
  it('never exposes card methods', async () => {
    const m = await enabledPlatformMethods(dbWith([{ type: 'card', enabled: true }, { type: 'stripe', enabled: true }]))
    expect(m.map((x) => x.type)).toEqual(['gcash', 'maya'])
  })
})
