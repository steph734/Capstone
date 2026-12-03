import { sendAppointmentConfirmationEmail } from '../appointmentEmail.js'

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }

  const { email } = req.body || {}
  if (!email) {
    return res.status(400).json({ error: 'Missing email' })
  }

  try {
    // Clinic details are never taken from the browser: the server adds them from the branch record where it sends emails itself.
    const { clinic: _ignored, ...body } = req.body || {}
    const result = await sendAppointmentConfirmationEmail(body)
    return res.status(200).json(result)
  } catch (err) {
    return res.status(400).json({ error: err.message })
  }
}
