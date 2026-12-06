// The clinic's online payment methods: GCash and Maya QR codes only (no cards).
// Collection `payment_methods`: { clinic_id, type: 'gcash' | 'maya', qr_image_url, account_name_masked, enabled, updated_at }.
// The Owner manages the rows in Settings > Payments. Until a row exists for a method, the clinic's existing QR image is
// offered (so online payment keeps working), with no account name shown.
import { CLINIC_ID } from './entitlements.js'

export const METHOD_TYPES = ['gcash', 'maya']
export const METHOD_LABEL = { gcash: 'GCash', maya: 'Maya' }
// What the payments collection calls each method (see paymentProofRules.js / paymentAttempts.js).
export const API_METHOD = { gcash: 'gcash', maya: 'paymaya' }
const DEFAULT_QR = { gcash: '/instapay-qr.jpg', maya: '/maya-qr.jpg' }

export async function listPaymentMethods(db) {
  const rows = await db.collection('payment_methods').find({ clinic_id: CLINIC_ID, type: { $in: METHOD_TYPES } }).toArray()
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

// What a patient needs to pay: only the enabled methods, and nothing else.
export async function enabledPaymentMethods(db) {
  return (await listPaymentMethods(db)).filter((m) => m.enabled).map(({ type, label, apiMethod, qrUrl, accountName }) => ({ type, label, apiMethod, qrUrl, accountName }))
}
