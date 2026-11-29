// The Manager picked in step 2 of the Add / Edit branch form: { userId } or { inviteEmail }.
// It is checked BEFORE the branch is saved and applied right after.
import { checkAssignable, checkInvite, assignManager, inviteManager, ManagerError } from './branchManagers.js'

export async function checkManagerChoice(db, branch, choice) {
  try {
    if (choice?.userId) {
      if (String(branch?.manager_user_id || '') === String(choice.userId)) return {} // unchanged
      await checkAssignable(db, branch, choice.userId)
      return { userId: String(choice.userId) }
    }
    const email = String(choice?.inviteEmail || '').trim().toLowerCase()
    if (!email || (branch?.manager_invite?.email === email && new Date(branch.manager_invite.expires_at) > new Date())) return {}
    await checkInvite(db, branch, email)
    return { inviteEmail: email }
  } catch (err) {
    if (err instanceof ManagerError) return { error: err.message }
    throw err
  }
}

export async function applyManagerChoice(ctx, branch, choice) {
  if (choice.userId) { await assignManager(ctx, branch, choice.userId); return {} }
  if (choice.inviteEmail) {
    const out = await inviteManager(ctx, branch, choice.inviteEmail)
    return out.emailSent ? {} : { warning: 'The invite was saved but the email could not be sent. Use Resend.' }
  }
  return {}
}
