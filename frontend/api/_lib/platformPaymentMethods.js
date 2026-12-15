// TherapyPro's OWN payment methods: the GCash and Maya QR codes clinics pay their plan to.
// Collection `platform_payment_methods`: { type: 'gcash' | 'maya', qr_image_url, account_name_masked, enabled, updated_at }.
// These belong to the platform, not to a clinic: they are separate from the clinic's `payment_methods` (patients paying
// for sessions, see paymentMethods.js), and only the Super Admin edits them (Super Admin > Settings > Platform payments).
// Until the Super Admin saves a row for a method, the QR images the plan checkout already used are offered, so paying
// keeps working. They are set here on the server, never in the browser.
import { METHOD_LABEL, API_METHOD } from './paymentMethods.js'

const METHOD_TYPES = ['gcash', 'maya'] // the subscription is paid by GCash or Maya only

const DEFAULT_QR = { gcash: '/instapay-qr.jpg', maya: '/maya-qr.jpg' }

export async function listPlatformMethods(db) {
  const rows = await db.collection('platform_payment_methods').find({ type: { $in: METHOD_TYPES } }).toArray()
  return METHOD_TYPES.map((type) => {
    const row = rows.find((r) => r.type === type)
    return {
      type, label: METHOD_LABEL[type], apiMethod: API_METHOD[type],
      enabled: row ? row.enabled !== false : true,
      qrUrl: row?.qr_image_url || DEFAULT_QR[type],
      accountName: row?.account_name_masked || '',
      configured: Boolean(row),
    }
  })
}

// What an Owner needs to pay: only the enabled methods, and nothing else.
export async function enabledPlatformMethods(db) {
  return (await listPlatformMethods(db)).filter((m) => m.enabled).map(({ type, label, apiMethod, qrUrl, accountName }) => ({ type, label, apiMethod, qrUrl, accountName }))
}
