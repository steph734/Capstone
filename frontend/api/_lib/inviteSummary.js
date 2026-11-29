// What the screens may know about a pending Manager invite (never the token hash).
export const inviteExpired = (invite, now = new Date()) => Boolean(invite) && new Date(invite.expires_at) <= now
export const inviteSummary = (invite, now = new Date()) => (invite ? { email: invite.email, expiresAt: invite.expires_at, expired: inviteExpired(invite, now) } : null)
