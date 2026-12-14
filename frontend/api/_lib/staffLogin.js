// The "You're hired!" login e-mail for staff: issues a fresh sign-in link and temporary password and sends them.
// Used by Add New Staff (both upload modes) and by "Resend login". The password goes into the e-mail only:
// it is never returned, logged or shown to the owner.
import { sendStaffLoginEmail } from './employeeEmails.js'
import { DOC_LABELS, docsFor, fullName, issueInvite, issueTempPassword } from './staffOnboarding.js'

export async function sendStaffLogin(db, { employee, user, email, createdBy, base }) {
  const { token } = await issueInvite(db, { employee, userId: user._id, email, createdBy })
  const sentAt = new Date()
  await db.collection('employees').updateOne({ _id: employee._id }, { $set: { invite_sent_at: sentAt, updated_at: sentAt } })
  // Until they have chosen a password, every send carries a NEW temporary password (the previous one stops working).
  const tempPassword = user.must_change_password ? await issueTempPassword(db, user._id) : null
  const documentsBy = employee.documents_uploaded_by === 'owner' ? 'owner' : 'employee'
  const missing = documentsBy === 'owner' ? [] : (await docsFor(db, employee._id)).filter((d) => d.status !== 'uploaded').map((d) => DOC_LABELS[d.type])
  await sendStaffLoginEmail({ email, name: fullName(employee), tempPassword, link: `${base}/staff-invite?token=${encodeURIComponent(token)}`, documentsBy, missing })
  return { hasTempPassword: Boolean(tempPassword) }
}
