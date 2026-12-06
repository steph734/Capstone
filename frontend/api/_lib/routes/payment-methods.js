// GET /api/payment-methods -> { methods: [{ type, label, apiMethod, qrUrl, accountName }] }
// The enabled online payment methods (GCash and Maya QR) for the booking checkout. Any signed-in user.
import { getMongo, getDb } from '../mongo.js'
import { enabledPaymentMethods } from '../paymentMethods.js'

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).json({ error: 'Method not allowed' })
  }
  try {
    await getMongo()
    const methods = await enabledPaymentMethods(await getDb())
    res.setHeader('Cache-Control', 'private, no-store')
    return res.status(200).json({ methods })
  } catch (err) {
    console.error('payment methods error:', err.message)
    return res.status(500).json({ error: 'Could not load the payment methods.' })
  }
}
