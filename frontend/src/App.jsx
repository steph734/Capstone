import { useState, useEffect, useCallback } from 'react'
import TherapistSetupModal from './components/TherapistSetupModal'
import StaffInvite from './pages/StaffInvite'
import useEntitlements, { invalidateEntitlements, clearEntitlements } from './hooks/useEntitlements'
import { BrowserRouter as Router, Routes, Route, Navigate, useNavigate, useLocation } from 'react-router-dom'
import { MessagesProvider } from './context/MessagesContext'
import StreamProvider from './stream/StreamProvider'
import { clearAll as clearOfflineData } from './offline/db'
import { startSync, stopSync } from './offline/syncService'
import { installReadCache, uninstallReadCache } from './offline/readCache'
import SyncStatus from './offline/SyncStatus'
import { ProgressProvider } from './context/ProgressContext'
import { AnalyticsProvider } from './context/AnalyticsContext'
import { loadAccessibilityPrefs, applyAccessibilityPrefs } from './utils/accessibilityPrefs'
import { getResetPassword } from './utils/passwordResets'
import { TEMP_USERS, getEffectiveUsers } from './utils/accounts'
import { sha256Hex } from './utils/hash'
import AcceptManagerInvitePage from './pages/AcceptManagerInvitePage'
import { setBranchScope } from './utils/branchScope'
import { initialsAvatar } from './utils/initialsAvatar'
import ConfirmEmailPage from './pages/ConfirmEmailPage'
import { authFetch } from './utils/session'
import { getSessionToken, setSessionToken } from './utils/session'
import IdleGate from './components/idle/IdleGate'
import SessionExpiredPage from './pages/SessionExpiredPage'
import { clearLastActivity } from './session/sessionBus'
import './GlobalToast.css'
import Splash from './pages/Splash'
import Login from './pages/Login'
import SignUp from './pages/SignUp'
import SocialFinishSetup from './pages/SocialFinishSetup'
import LinkAccount from './pages/LinkAccount'
import VerifyOtp from './pages/VerifyOtp'
import ForgotPassword from './pages/ForgotPassword'
import VerifyResetOtp from './pages/VerifyResetOtp'
import ResetPassword from './pages/ResetPassword'
import StaffSetup from './pages/StaffSetup'
import SetPassword from './pages/SetPassword'
import Dashboard from './pages/Dashboard'
import TherapyDetail from './pages/TherapyDetail'
import AppointmentsPage from './pages/AppointmentsPage'
import NotesPage from './pages/NotesPage'
import MessagesPage from './pages/MessagesPage'
import SubscriptionPage from './pages/SubscriptionPage'
import TermsPolicies from './pages/patient/TermsPolicies'
import SettingsPage from './pages/SettingsPage'
import HelpSupportPage from './pages/help/HelpSupportPage'
import UpdatePaymentPage from './pages/UpdatePaymentPage'
import PaymentHistoryPage from './pages/PaymentHistoryPage'
import BookAppointmentPage from './pages/BookAppointmentPage'
import RecommendationBookingPage from './pages/RecommendationBookingPage'
import SuperAdminDashboard from './pages/admin/SuperAdminDashboard'
import BranchesPage from './pages/admin/BranchesPage'
import AdminSubscriptionPage from './pages/admin/AdminSubscriptionPage'
import GamesLibraryPage from './pages/admin/GamesLibraryPage'
import GamifiedLibraryDashboardPage from './pages/admin/GamifiedLibraryDashboardPage'
import GamifiedBadgesPage from './pages/admin/GamifiedBadgesPage'
import GamifiedStatsPage from './pages/admin/GamifiedStatsPage'
import AuditLogsPage from './pages/admin/AuditLogsPage'
import SystemMaintenancePage from './pages/admin/SystemMaintenancePage'
import OpenModulesPage from './pages/admin/OpenModulesPage'
import ScopeRibbons from './superAdmin/ScopeRibbons'
import { exitView, getReturn } from './superAdmin/scopeSession'
import SystemHealthPage from './pages/admin/SystemHealth'
import DowntimeProvider from './downtime/DowntimeProvider'
import { notifyDowntime } from './downtime/api'
import OwnerDashboard from './pages/owner/OwnerDashboard'
import OwnerAppointmentsPage from './pages/owner/OwnerAppointmentsPage'
import OwnerPatientsPage from './pages/owner/OwnerPatientsPage'
import OwnerStaffPage from './pages/owner/OwnerStaffPage'
import OwnerReportsPage from './pages/owner/OwnerReportsPage'
import OwnerBillingPage from './pages/owner/OwnerBillingPage'
import OwnerBillingInvoicesPage from './pages/owner/OwnerBillingInvoicesPage'
import OwnerBillingExpensesPage from './pages/owner/OwnerBillingExpensesPage'
import OwnerBillingPayoutsPage from './pages/owner/OwnerBillingPayoutsPage'
import OwnerBillingSettingsPage from './pages/owner/OwnerBillingSettingsPage'
import OwnerSubscriptionPage from './pages/owner/OwnerSubscriptionPage'
import OwnerSpeechToTextPage from './pages/owner/OwnerSpeechToTextPage'
import OwnerTextToSpeechPage from './pages/owner/OwnerTextToSpeechPage'
import OwnerSpeechFeaturesPage from './pages/owner/OwnerSpeechFeaturesPage'
import OwnerGamifiedActivitiesPage from './pages/owner/OwnerGamifiedActivitiesPage'
import OwnerGamifiedPatientStatsPage from './pages/owner/OwnerGamifiedPatientStatsPage'
import OwnerGamePreviewPage from './pages/owner/OwnerGamePreviewPage'
import GameBuilderPage from './pages/admin/GameBuilderPage'
import SupportTicketsPage from './pages/admin/SupportTicketsPage'
import TicketDetailPage from './pages/admin/tickets/TicketDetailPage'
import SupportFaqsPage from './pages/admin/SupportFaqsPage'
import PaoBot from './components/PaoBot/PaoBot'
import PatientReschedule from './components/reschedule/PatientReschedule'
import { clearPaoSession } from './components/PaoBot/api'
import OwnerActivityLibraryPage from './pages/owner/OwnerActivityLibraryPage'
import OwnerRequestGamePage from './pages/owner/OwnerRequestGamePage'
import OwnerSettingsPage from './pages/owner/OwnerSettingsPage'
import TherapistSpeechToTextPage from './pages/therapist/TherapistSpeechToTextPage'
import TherapistTextToSpeechPage from './pages/therapist/TherapistTextToSpeechPage'
import TherapistSpeechFeaturesPage from './pages/therapist/TherapistSpeechFeaturesPage'
import TherapistGamifiedActivitiesPage from './pages/therapist/TherapistGamifiedActivitiesPage'
import TherapistPatientStatsPage from './pages/therapist/TherapistPatientStatsPage'
import TherapistActivityLibraryPage from './pages/therapist/TherapistActivityLibraryPage'
import PatientSpeechToTextPage from './pages/PatientSpeechToTextPage'
import PatientTextToSpeechPage from './pages/PatientTextToSpeechPage'
import PatientSpeechFeaturesPage from './pages/PatientSpeechFeaturesPage'
import PatientGamifiedActivitiesPage from './pages/PatientGamifiedActivitiesPage'
import PatientProgressPage from './pages/PatientProgressPage'
import PatientAssignedExercisesPage from './pages/PatientAssignedExercisesPage'
import PatientEmailPage from './pages/PatientEmailPage'
import TherapistDashboard from './pages/therapist/TherapistDashboard'
import TherapistPatientsPage from './pages/therapist/TherapistPatientsPage'
import TherapistEmailPage from './pages/therapist/TherapistEmailPage'
import TherapistAppointmentsPage from './pages/therapist/TherapistAppointmentsPage'
import SecretaryPaymentsPage from './pages/therapist/secretary/SecretaryPaymentsPage'
import TherapistAttendancePage from './pages/therapist/TherapistAttendancePage'
import TherapistNotesProgressPage from './pages/therapist/TherapistNotesProgressPage'
import TherapistAssignExercisesPage from './pages/therapist/TherapistAssignExercisesPage'
import SendGamesHomePage from './pages/therapist/assign/SendGamesHomePage'
import TherapistSubscriptionPage from './pages/therapist/TherapistSubscriptionPage'
import TherapistProfilePage from './pages/therapist/TherapistProfilePage'
import TherapistReportPage from './pages/therapist/TherapistReportPage'
import AdminProfilePage from './pages/admin/AdminProfilePage'
import OwnerProfilePage from './pages/owner/OwnerProfilePage'
import PatientProfilePage from './pages/PatientProfilePage'

// Prototype accounts and the "effective login email" logic live in
// ./utils/accounts so the forgot-password flow can resolve accounts the same way.

// Owner screens a branch Manager also gets (the server limits them to the Manager's branch).
const isBranchStaff = (role) => role === 'Owner' || role === 'Manager'

const getHomePath = (role) => {
  if (role === 'Super Admin') return '/admin/dashboard'
  if (role === 'Owner' || role === 'Manager') return '/owner/dashboard'
  if (role === 'Therapist') return '/therapist/dashboard'
  return '/dashboard'
}

// A parent who opens a "Set next therapy session" link while signed out is sent
// to /login first; remember the link so they land back on it afterwards.
const POST_LOGIN_KEY = 'tp_post_login'
const RECOMMENDATION_PATH = /^\/appointments\/recommendation\/[a-f0-9]{24}$/i
const rememberPostLogin = (path) => { try { if (RECOMMENDATION_PATH.test(path)) sessionStorage.setItem(POST_LOGIN_KEY, path) } catch { /* storage unavailable */ } }
const forgetPostLogin = () => { try { sessionStorage.removeItem(POST_LOGIN_KEY) } catch { /* storage unavailable */ } }
const landingPath = (role) => {
  if (role === 'Patient') {
    try { const p = sessionStorage.getItem(POST_LOGIN_KEY); if (p && RECOMMENDATION_PATH.test(p)) return p } catch { /* storage unavailable */ }
  }
  return getHomePath(role)
}

// Signed out: stash this exact link, then go sign in.
function RecommendationLoginRedirect() {
  const loc = useLocation()
  rememberPostLogin(loc.pathname)
  return <Navigate to="/login" replace />
}

// Signed in as the guardian: the link has done its job, so stop redirecting back to it.
function RecommendationBookingRoute(props) {
  useEffect(() => { forgetPostLogin() }, [])
  return <RecommendationBookingPage {...props} />
}

// Login wrapper to handle authentication
function LoginWrapper({ onLogin, onVerify2fa, onSocialSignedIn }) {
  const navigate = useNavigate()
  
  const handleLogin = async (email, password, captchaToken) => {
    const result = await onLogin(email, password, captchaToken)
    if (result.success) {
      navigate(landingPath(result.user?.role))
    } else if (result.requiresVerification) {
      navigate('/verify-otp', { state: { email: result.email || email } })
    }
    return result
  }

  return (
    <Login
      onLogoClick={() => navigate('/')}
      onSignUpClick={() => navigate('/signup')}
      onForgotPasswordClick={() => navigate('/forgot-password')}
      onLogin={handleLogin}
      onSocialSignedIn={onSocialSignedIn}
      onVerify2fa={async (email, code) => {
        const result = await onVerify2fa(email, code)
        if (result.success) navigate(landingPath(result.user?.role))
        return result
      }}
    />
  )
}

function App() {
  const [isAuthenticated, setIsAuthenticated] = useState(() => {
    return localStorage.getItem('isAuthenticated') === 'true'
  })
  const [currentUser, setCurrentUser] = useState(() => {
    try {
      const saved = localStorage.getItem('currentUser')
      return saved ? JSON.parse(saved) : null
    } catch {
      return null
    }
  })
  useEffect(() => { localStorage.removeItem('activePlan'); localStorage.removeItem('activePlanTrialEnds') }, []) // old client-side plan values are no longer used
  // A new hire from "Add New Staff" who has not been activated yet: only the setup modal is shown (the API refuses
  // everything else with ONBOARDING_REQUIRED until the Owner finishes "Review & add").
  const inSetup = isAuthenticated && !currentUser?.scope && currentUser?.onboarding === true
  const [ownerBetaTier, setOwnerBetaTier] = useState(() => localStorage.getItem('betaTier') || null)
  // The paid, active subscription tier ('silver' | 'gold' | null). Set once a
  // Stripe payment succeeds; supersedes the beta preview flag above.
  // The clinic's plan comes from the server (GET /api/me/entitlements), resolved from its stored subscription. It is NOT kept
  // in localStorage / sessionStorage / the login token, so every role sees the same plan and a downgrade reaches everyone.
  const { ent: clinicEnt } = useEntitlements({ enabled: isAuthenticated && !inSetup })
  const ownerActivePlan = clinicEnt && clinicEnt.plan_key !== 'FREE' ? clinicEnt.plan_key.toLowerCase() : null
  // ISO date string when the current plan is on a free trial, else null.
  const ownerPlanTrialEnds = clinicEnt?.is_trial ? clinicEnt.renews_at : null
  // Shown as a top-right toast right after a successful login, on whichever
  // dashboard the user lands on — cleared automatically after a few seconds.
  const [loginToast, setLoginToast] = useState(null)

  useEffect(() => {
    applyAccessibilityPrefs(loadAccessibilityPrefs())
  }, [])

  // Offline sync (the engine in src/offline/) runs for signed-in therapists, patients/guardians and owners.
  // What each role can do offline is decided on the SERVER (see api/_lib/syncRules.js).
  // Patients and owners also get the read-only cache, so pages they already opened still show
  // their last data with no connection. Everything stops on logout (handleLogout), which also
  // erases the local copy.
  // Never during a Super Admin view (view-as / module / sandbox): offline sync would write as the viewed person.
  const syncRole = isAuthenticated && !inSetup && !currentUser?.scope && ['Therapist', 'Patient', 'Owner'].includes(currentUser?.role) ? currentUser.role : null
  useEffect(() => {
    if (syncRole) {
      startSync(syncRole)
      installReadCache(syncRole, currentUser?.email || null)
    } else {
      stopSync()
      uninstallReadCache()
    }
  }, [syncRole]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!loginToast) return
    const timer = setTimeout(() => setLoginToast(null), 3500)
    return () => clearTimeout(timer)
  }, [loginToast])

  const handleOwnerBetaActivate = (tier) => {
    setOwnerBetaTier(tier)
    if (tier) {
      localStorage.setItem('betaTier', tier)
    } else {
      localStorage.removeItem('betaTier')
    }
  }

  // The plan is changed on the server (payment confirm, trial, downgrade); this just refreshes what every page shows.
  const handleOwnerPlanActivate = () => { invalidateEntitlements() }

  // `captchaToken`: the reCAPTCHA checkbox token from the login form; /api/auth/login checks it with Google.
  const handleLogin = async (email, password, captchaToken = null) => {
    const typedEmail = String(email || '').trim().toLowerCase()

    // 1. Local check: built-in password, or one set via the reset flow in THIS
    //    browser. A local reset password replaces the built-in one.
    let matchedUser = getEffectiveUsers().find((user) => {
      if (user.email.trim().toLowerCase() !== typedEmail) return false
      const resetPassword = getResetPassword(user.email)
      return resetPassword ? password === resetPassword : password === user.password
    })
    if (matchedUser) matchedUser = { ...matchedUser, localDemo: true }

    // Hash before it ever hits the wire — the network payload (and any request
    // logs) should never carry the raw password, only this digest. The server
    // treats it as an opaque string, so it must be hashed the same way here as
    // it was when the password was set (see SignUp.jsx and ResetPassword.jsx).
    const passwordHash = await sha256Hex(password)

    // 2. Server check: a password changed on another browser/device lives only in
    //    the shared store. Ask the API to verify it and tell us which account.
    if (!matchedUser) {
      try {
        const res = await fetch('/api/verify-credentials', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: typedEmail, password: passwordHash }),
        })
        if (res.ok) {
          const data = await res.json().catch(() => ({}))
          if (data.match) {
            const base = TEMP_USERS.find((user) => user.role === data.role)
            if (base) matchedUser = { ...base, email: typedEmail }
          }
        }
      } catch {
        // API unreachable (offline, or plain `npm run dev`) — step 1 is all we have.
      }
    }

    // Therapist and owner accounts hold or oversee clinical records: they can
    // only sign in through the server (password + emailed code), never from
    // the built-in demo list that ships in this bundle.
    if (matchedUser && (matchedUser.role === 'Therapist' || matchedUser.role === 'Owner')) matchedUser = null

    // 3. MongoDB check: accounts created through the Sign Up page live in the
    //    `users` collection, served by the Vercel function at /api/auth/login
    //    (frontend/api/_lib/routes/auth-login.js) — same origin, so it works
    //    both locally (`vercel dev`) and once deployed.
    if (!matchedUser) {
      try {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: typedEmail, password: passwordHash, captchaToken }),
        })
        const data = await res.json().catch(() => ({}))
        if (res.ok && data.requires2fa) {
          // Right password; now ask for the 6-digit code that was just emailed.
          return { success: false, requires2fa: true, email: data.email || typedEmail, message: data.message }
        } else if (res.ok && data.user) {
          setSessionToken(data.token || '')
          setBranchScope('')
          matchedUser = { avatar: '/therapy-pro-logo.png', ...data.user }
        } else if (res.status === 503 && data.code === 'SYSTEM_DOWNTIME') {
          // The system is down for an update and this role may not sign in: Login shows the maintenance screen, not an error.
          return { success: false, maintenance: true, message: data.error }
        } else if (res.status === 400 && data.code === 'CAPTCHA_FAILED') {
          return { success: false, message: data.error }
        } else if (res.status === 403 && data.code === 'TEMP_PASSWORD_EXPIRED') {
          // A new hire's emailed temporary password is only valid for 48 hours.
          return { success: false, message: data.error }
        } else if (res.status === 403 && data.requiresVerification) {
          // Right password, but the email was never confirmed. The backend just
          // re-sent a code — route the user to the verification screen.
          return {
            success: false,
            requiresVerification: true,
            email: data.email || typedEmail,
            message: data.error || 'Please verify your email to continue.',
          }
        } else if (res.status === 423) {
          // 5 failed attempts in a row locks the account for 5 minutes.
          const mins = data.lockUntil
            ? Math.max(1, Math.ceil((new Date(data.lockUntil).getTime() - Date.now()) / 60000))
            : 5
          return {
            success: false,
            locked: true,
            message: data.error || `Too many failed attempts. Try again in ${mins} minute${mins === 1 ? '' : 's'}.`,
          }
        }
      } catch {
        // /api not reachable (plain `npm run dev`) — fall through to "invalid" below.
      }
    }

    if (matchedUser && matchedUser.localDemo) {
      try {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: typedEmail, password: passwordHash, captchaToken }),
        })
        const data = await res.json().catch(() => ({}))
        if (res.status === 503 && data.code === 'SYSTEM_DOWNTIME') { setSessionToken(''); return { success: false, maintenance: true, message: data.error } }
        // The built-in demo accounts pass the same "I'm not a robot" check.
        if (res.status === 400 && data.code === 'CAPTCHA_FAILED') { setSessionToken(''); return { success: false, message: data.error } }
        setSessionToken(res.ok && data.token ? data.token : '')
      } catch {
        setSessionToken('')
      }
      matchedUser = { ...matchedUser }
      delete matchedUser.localDemo
    }

    if (matchedUser) {
      setIsAuthenticated(true)
      setCurrentUser(matchedUser)
      localStorage.setItem('isAuthenticated', 'true')
      localStorage.setItem('currentUser', JSON.stringify(matchedUser))
      setLoginToast('Login successful!')
      return { success: true, user: matchedUser }
    }
    return { success: false, message: 'Invalid email or password' }
  }

  // Second step of a therapist / owner login: the emailed 6-digit code.
  const handleVerify2fa = async (email, code) => {
    try {
      const res = await fetch('/api/auth/verify-login-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, code }),
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok && data.user) {
        setSessionToken(data.token || '')
        const user = { avatar: '/therapy-pro-logo.png', ...data.user }
        setIsAuthenticated(true)
        setCurrentUser(user)
        localStorage.setItem('isAuthenticated', 'true')
        localStorage.setItem('currentUser', JSON.stringify(user))
        setLoginToast('Login successful!')
        return { success: true, user }
      }
      if (res.status === 503 && data.code === 'SYSTEM_DOWNTIME') return { success: false, maintenance: true, message: data.error }
      return { success: false, locked: res.status === 423, message: data.error || 'That code is not valid.' }
    } catch {
      return { success: false, message: 'Could not reach the server. Please try again.' }
    }
  }

  // `reason`: 'idle' when the idle timer ended the session, otherwise a normal logout (pages pass a click event here, which counts as manual).
  const handleLogout = (reason) => {
    // Inside a Super Admin view, "sign out" (or the view timing out) ends the view and returns to the Super Admin.
    if (currentUser?.scope && getReturn()) { leaveView(); return }
    const why = reason === 'idle' ? 'idle' : 'manual'
    // End the server session too, so the token stops working immediately. keepalive lets it finish even while the page navigates or closes.
    const token = getSessionToken()
    if (token) fetch('/api/auth/logout', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ reason: why }) }).catch(() => {})
    clearLastActivity()
    setSessionToken('')
    stopSync() // stop sending/receiving before the local copy is erased
    uninstallReadCache()
    clearOfflineData().catch(() => {}) // erase the on-device copy of clinical data
    setIsAuthenticated(false)
    setCurrentUser(null)
    localStorage.removeItem('isAuthenticated')
    localStorage.removeItem('currentUser')
    clearEntitlements()
    clearPaoSession() // Pao's chat history is session-only and ends with the login
  }

  // Exit view: end it on the server, put the Super Admin's own sign-in back and reload on Open modules (a reload clears
  // every cache that belonged to the viewed account).
  const leaveView = async () => {
    const back = await exitView()
    try {
      if (back) localStorage.setItem('currentUser', JSON.stringify(back))
      else { localStorage.removeItem('currentUser'); localStorage.removeItem('isAuthenticated') }
    } catch { /* storage unavailable */ }
    window.location.assign(back ? '/super-admin/open-modules' : '/login')
  }

  const handleUpdateUser = (updates) => {
    // The account email is the one the server session was issued for. Every API call sends it and the server rejects any
    // other ("You can only act on your own account"), so a profile page must never overwrite it with a locally saved
    // profile email. Only display details (name, avatar, ...) are updated here.
    // `accountEmail` is passed only after the server has changed the sign-in email in the database.
    const { email: _accountEmail, accountEmail, ...safe } = updates || {}
    if (accountEmail) safe.email = accountEmail
    setCurrentUser((prev) => {
      const next = { ...prev, ...safe }
      localStorage.setItem('currentUser', JSON.stringify(next))
      return next
    })
  }

  // One-time staff sign-in link (/staff-invite): the server already checked the link and opened a session.
  const handleInviteSignIn = (user, token) => {
    setSessionToken(token)
    setBranchScope('')
    const u = { avatar: '/therapy-pro-logo.png', ...user }
    setIsAuthenticated(true)
    setCurrentUser(u)
    localStorage.setItem('isAuthenticated', 'true')
    localStorage.setItem('currentUser', JSON.stringify(u))
  }

  // Continue with Google / Facebook: the server verified the provider and issued the same session as the password
  // login. Stores it the same way and returns where to land (the normal role redirect).
  const handleSocialSignIn = useCallback((user, token) => {
    handleInviteSignIn(user, token)
    setLoginToast('Login successful!')
    return landingPath(user?.role)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // A therapist's setup state is confirmed with the server on every load (the flag in localStorage is only a hint).
  useEffect(() => {
    if (!isAuthenticated || currentUser?.scope || currentUser?.role !== 'Therapist') return undefined
    let cancelled = false
    authFetch('/api/me/onboarding')
      .then((d) => { if (!cancelled && Boolean(d.required) !== Boolean(currentUser?.onboarding)) handleUpdateUser({ onboarding: Boolean(d.required) }) })
      .catch(() => {})
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated, currentUser?.email, currentUser?.role])
  const finishSetup = useCallback(() => handleUpdateUser({ onboarding: false }), []) // eslint-disable-line react-hooks/exhaustive-deps

  // The saved name and photo (from the server) are applied to the signed-in user as soon as the app knows who
  // they are, so every page and sidebar shows them after a reload or a fresh login, not only the profile page.
  useEffect(() => {
    if (!isAuthenticated || currentUser?.scope || !['Patient', 'Therapist', 'Owner', 'Manager'].includes(currentUser?.role) || !currentUser?.email) return undefined
    let cancelled = false
    // Name and photo come from /api/profile.
    const read = authFetch('/api/profile').then(({ profile }) => ({ name: profile.name, avatar: profile.photoUrl || initialsAvatar(profile.name), accountEmail: profile.email })).catch(() => null)
    read.then((saved) => {
      if (cancelled || !saved) return
      const patch = {}
      if (saved.name && saved.name !== currentUser.name) patch.name = saved.name
      if (saved.avatar && saved.avatar !== currentUser.avatar) patch.avatar = saved.avatar
      if (saved.accountEmail && saved.accountEmail !== currentUser.email) patch.accountEmail = saved.accountEmail // a confirmed email change
      if (Object.keys(patch).length) handleUpdateUser(patch)
    })
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated, currentUser?.email, currentUser?.role])

  return (
    <StreamProvider user={currentUser}>
    <MessagesProvider>
    <ProgressProvider>
    <AnalyticsProvider>
    <Router>
      {loginToast && (
        <div className="global-toast-success" role="status" aria-live="polite">
          <span className="global-toast-icon">✓</span>
          {loginToast}
        </div>
      )}
      <IdleGate isAuthenticated={isAuthenticated} role={currentUser?.role} onLogout={handleLogout} />
      {isAuthenticated && currentUser?.scope && <ScopeRibbons user={currentUser} onExit={leaveView} />}
      <DowntimeProvider isAuthenticated={isAuthenticated} role={currentUser?.role} onLogout={handleLogout}>
      {inSetup ? (
        <TherapistSetupModal user={currentUser} onLogout={handleLogout} onComplete={finishSetup} />
      ) : (
      <Routes>
        <Route path="/staff-invite" element={<StaffInvite onSignedIn={handleInviteSignIn} />} />
        <Route path="/confirm-email" element={<ConfirmEmailPage />} />
        <Route path="/accept-manager-invite" element={<AcceptManagerInvitePage />} />
        <Route path="/session-expired" element={<SessionExpiredPage />} />
        <Route 
          path="/" 
          element={
            isAuthenticated ? (
              <Navigate to={getHomePath(currentUser?.role)} replace />
            ) : (
              <Splash onLogoClick={() => {}} />
            )
          } 
        />
        
        <Route 
          path="/login" 
          element={
            isAuthenticated ? (
              <Navigate to={landingPath(currentUser?.role)} replace />
            ) : (
              <LoginWrapper onLogin={handleLogin} onVerify2fa={handleVerify2fa} onSocialSignedIn={handleSocialSignIn} />
            )
          }
        />

        <Route
          path="/signup"
          element={<SignUp onSocialSignedIn={handleSocialSignIn} />}
        />
        <Route
          path="/signup/finish"
          element={isAuthenticated ? <Navigate to={landingPath(currentUser?.role)} replace /> : <SocialFinishSetup onSignedIn={handleSocialSignIn} />}
        />
        <Route
          path="/link-account"
          element={isAuthenticated ? <Navigate to={landingPath(currentUser?.role)} replace /> : <LinkAccount onSignedIn={handleSocialSignIn} />}
        />

        <Route
          path="/verify-otp"
          element={<VerifyOtp />}
        />

        <Route
          path="/forgot-password"
          element={<ForgotPassword />}
        />

        <Route
          path="/verify-reset-otp"
          element={<VerifyResetOtp />}
        />

        <Route
          path="/reset-password"
          element={<ResetPassword />}
        />

        <Route
          path="/staff-setup"
          element={<StaffSetup />}
        />

        <Route
          path="/set-password"
          element={<SetPassword />}
        />

        <Route 
          path="/dashboard" 
          element={
            isAuthenticated ? (
              currentUser?.role === 'Super Admin' ? (
                <Navigate to="/admin/dashboard" replace />
              ) : currentUser?.role === 'Owner' ? (
                <Navigate to="/owner/dashboard" replace />
              ) : currentUser?.role === 'Therapist' ? (
                <Navigate to="/therapist/dashboard" replace />
              ) : (
                <Dashboard user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          } 
        />

        <Route
          path="/admin/dashboard"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Super Admin' ? (
                <SuperAdminDashboard user={currentUser} onLogout={handleLogout} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/owner/dashboard"
          element={
            isAuthenticated ? (
              isBranchStaff(currentUser?.role) ? (
                <OwnerDashboard user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={currentUser?.role === 'Super Admin' ? '/admin/dashboard' : '/dashboard'} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/owner/appointments"
          element={
            isAuthenticated ? (
              isBranchStaff(currentUser?.role) ? (
                <OwnerAppointmentsPage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={currentUser?.role === 'Super Admin' ? '/admin/dashboard' : '/dashboard'} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/owner/patients"
          element={
            isAuthenticated ? (
              isBranchStaff(currentUser?.role) ? (
                <OwnerPatientsPage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={currentUser?.role === 'Super Admin' ? '/admin/dashboard' : '/dashboard'} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/owner/staff"
          element={
            isAuthenticated ? (
              isBranchStaff(currentUser?.role) ? (
                <OwnerStaffPage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={currentUser?.role === 'Super Admin' ? '/admin/dashboard' : '/dashboard'} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/owner/reports"
          element={
            isAuthenticated ? (
              isBranchStaff(currentUser?.role) ? (
                <OwnerReportsPage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={currentUser?.role === 'Super Admin' ? '/admin/dashboard' : '/dashboard'} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/owner/billing"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Owner' ? (
                <OwnerBillingPage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={currentUser?.role === 'Super Admin' ? '/admin/dashboard' : '/dashboard'} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/owner/billing/invoices"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Owner' ? (
                <OwnerBillingInvoicesPage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={currentUser?.role === 'Super Admin' ? '/admin/dashboard' : '/dashboard'} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/owner/billing/expenses"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Owner' ? (
                <OwnerBillingExpensesPage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={currentUser?.role === 'Super Admin' ? '/admin/dashboard' : '/dashboard'} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/owner/billing/payouts"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Owner' ? (
                <OwnerBillingPayoutsPage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={currentUser?.role === 'Super Admin' ? '/admin/dashboard' : '/dashboard'} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/owner/billing/settings"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Owner' ? (
                <OwnerBillingSettingsPage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={currentUser?.role === 'Super Admin' ? '/admin/dashboard' : '/dashboard'} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/owner/settings"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Owner' ? (
                <OwnerSettingsPage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/owner/subscription"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Owner' ? (
                <OwnerSubscriptionPage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} onBetaActivate={handleOwnerBetaActivate} activePlan={ownerActivePlan} planTrialEnds={ownerPlanTrialEnds} onPlanActivate={handleOwnerPlanActivate} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/owner/speech-to-text"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Owner' ? (
                <OwnerSpeechToTextPage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/owner/text-to-speech"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Owner' ? (
                <OwnerTextToSpeechPage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/therapist/dashboard"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Therapist' ? (
                <TherapistDashboard user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/therapist/patients"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Therapist' ? (
                <TherapistPatientsPage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />


        <Route
          path="/therapist/email"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Therapist' ? (
                <TherapistEmailPage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/therapist/appointments"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Therapist' ? (
                <TherapistAppointmentsPage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/therapist/payments"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Therapist' ? (
                <SecretaryPaymentsPage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/therapist/attendance"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Therapist' ? (
                <TherapistAttendancePage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/therapist/subscription"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Therapist' ? (
                <TherapistSubscriptionPage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} activePlan={ownerActivePlan} planTrialEnds={ownerPlanTrialEnds} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/therapist/notes-progress"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Therapist' ? (
                <TherapistNotesProgressPage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/therapist/assign-games"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Therapist' ? (
                <TherapistAssignExercisesPage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/therapist/assign-games/:sessionId/home"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Therapist' ? (
                <SendGamesHomePage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route path="/therapist/assign-exercises" element={<Navigate to="/therapist/assign-games" replace />} />

        <Route
          path="/therapist/speech-to-text"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Therapist' ? (
                <TherapistSpeechToTextPage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/therapist/text-to-speech"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Therapist' ? (
                <TherapistTextToSpeechPage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/patient/speech-to-text"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Patient' ? (
                <PatientSpeechToTextPage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/patient/text-to-speech"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Patient' ? (
                <PatientTextToSpeechPage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/owner/speech-features"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Owner' ? (
                <OwnerSpeechFeaturesPage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/therapist/speech-features"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Therapist' ? (
                <TherapistSpeechFeaturesPage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/patient/speech-features"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Patient' ? (
                <PatientSpeechFeaturesPage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/owner/gamified-activities"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Owner' ? (
                <OwnerGamifiedActivitiesPage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/owner/gamified-activities/patients/:patientId"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Owner' ? (
                <OwnerGamifiedPatientStatsPage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/admin/support-tickets"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Super Admin' ? (
                <SupportTicketsPage user={currentUser} onLogout={handleLogout} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/admin/support-tickets/:ticketId"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Super Admin' ? (
                <TicketDetailPage user={currentUser} onLogout={handleLogout} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/admin/support-faqs"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Super Admin' ? (
                <SupportFaqsPage user={currentUser} onLogout={handleLogout} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/admin/games-library/builder/new"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Super Admin' ? (
                <GameBuilderPage user={currentUser} onLogout={handleLogout} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/admin/games-library/builder/:gameId"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Super Admin' ? (
                <GameBuilderPage user={currentUser} onLogout={handleLogout} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/owner/gamified-activities/preview/:gameKey"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Owner' ? (
                <OwnerGamePreviewPage />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/owner/gamified-activities/library"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Owner' ? (
                <OwnerActivityLibraryPage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/owner/gamified-activities/request"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Owner' ? (
                <OwnerRequestGamePage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/therapist/gamified-activities"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Therapist' ? (
                <TherapistGamifiedActivitiesPage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/therapist/gamified-activities/patients/:patientId"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Therapist' ? (
                <TherapistPatientStatsPage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/therapist/gamified-activities/games"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Therapist' ? (
                <TherapistActivityLibraryPage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/therapist/profile"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Therapist' ? (
                <TherapistProfilePage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} onUpdateUser={handleUpdateUser} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/therapist/reports"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Therapist' ? (
                <TherapistReportPage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/therapist/reports/patient/:id"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Therapist' ? (
                <TherapistReportPage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/admin/profile"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Super Admin' ? (
                <AdminProfilePage user={currentUser} onLogout={handleLogout} onUpdateUser={handleUpdateUser} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/owner/profile"
          element={
            isAuthenticated ? (
              isBranchStaff(currentUser?.role) ? (
                <OwnerProfilePage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} onUpdateUser={handleUpdateUser} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/patient/profile"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Patient' ? (
                <PatientProfilePage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} onUpdateUser={handleUpdateUser} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/patient/gamified-activities"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Patient' ? (
                <PatientGamifiedActivitiesPage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/patient/assigned-exercises"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Patient' ? (
                <PatientAssignedExercisesPage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/patient/progress"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Patient' ? (
                <PatientProgressPage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/admin/branches"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Super Admin' ? (
                <BranchesPage user={currentUser} onLogout={handleLogout} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/admin/subscription"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Super Admin' ? (
                <AdminSubscriptionPage user={currentUser} onLogout={handleLogout} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/admin/games-library"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Super Admin' ? (
                <GamifiedLibraryDashboardPage user={currentUser} onLogout={handleLogout} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/admin/games-library/games"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Super Admin' ? (
                <GamesLibraryPage user={currentUser} onLogout={handleLogout} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/admin/games-library/badges"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Super Admin' ? (
                <GamifiedBadgesPage user={currentUser} onLogout={handleLogout} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/admin/games-library/stats"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Super Admin' ? (
                <GamifiedStatsPage user={currentUser} onLogout={handleLogout} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route path="/admin/games-library/points" element={<Navigate to="/admin/games-library/stats" replace />} />

        <Route
          path="/admin/audit-logs"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Super Admin' ? (
                <AuditLogsPage user={currentUser} onLogout={handleLogout} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />
        
        <Route 
          path="/therapy/:category" 
          element={
            isAuthenticated ? (
              <TherapyDetail />
            ) : (
              <Navigate to="/login" replace />
            )
          } 
        />

        <Route 
          path="/appointments" 
          element={
            isAuthenticated ? (
              currentUser?.role === 'Patient' ? (
                <AppointmentsPage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          } 
        />

        <Route 
          path="/appointments/book" 
          element={
            isAuthenticated ? (
              currentUser?.role === 'Patient' ? (
                <BookAppointmentPage user={currentUser} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          } 
        />
        <Route
          path="/appointments/recommendation/:id"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Patient' ? (
                <RecommendationBookingRoute user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <RecommendationLoginRedirect />
            )
          }
        />

        <Route 
          path="/notes" 
          element={
            isAuthenticated ? (
              currentUser?.role === 'Patient' ? (
                <NotesPage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          } 
        />

        <Route
          path="/messages"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Patient' ? (
                <MessagesPage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/patient/email"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Patient' ? (
                <PatientEmailPage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/subscription" 
          element={
            isAuthenticated ? (
              currentUser?.role === 'Patient' ? (
                <SubscriptionPage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          } 
        />

        <Route
          path="/patient/terms-policies"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Patient' ? (
                <TermsPolicies user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route
          path="/settings" 
          element={
            isAuthenticated ? (
              currentUser?.role === 'Patient' ? (
                <SettingsPage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          } 
        />

        <Route 
          path="/help" 
          element={
            isAuthenticated ? (
              (currentUser?.role === 'Patient' || currentUser?.role === 'Owner' || currentUser?.role === 'Therapist') ? (
                <HelpSupportPage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          } 
        />

        <Route 
          path="/subscription/update-payment" 
          element={
            isAuthenticated ? (
              currentUser?.role === 'Patient' ? (
                <UpdatePaymentPage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          } 
        />

        <Route 
          path="/subscription/payment-history" 
          element={
            isAuthenticated ? (
              currentUser?.role === 'Patient' ? (
                <PaymentHistoryPage user={currentUser} onLogout={handleLogout} betaTier={ownerBetaTier} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          } 
        />
        <Route
          path="/admin/system-health"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Super Admin' ? (
                <SystemHealthPage user={currentUser} onLogout={handleLogout} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />
        <Route
          path="/super-admin/open-modules"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Super Admin' && !currentUser?.scope ? (
                <OpenModulesPage user={currentUser} onLogout={handleLogout} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />
        <Route
          path="/admin/system-maintenance"
          element={
            isAuthenticated ? (
              currentUser?.role === 'Super Admin' ? (
                <SystemMaintenancePage user={currentUser} onLogout={handleLogout} />
              ) : (
                <Navigate to={getHomePath(currentUser?.role)} replace />
              )
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />
      </Routes>
      )}
      </DowntimeProvider>
      {isAuthenticated && !inSetup && ['Owner', 'Therapist', 'Patient'].includes(currentUser?.role) && <PaoBot user={currentUser} />}
      {isAuthenticated && !inSetup && currentUser?.role === 'Patient' && <PatientReschedule />}
      {/* Therapists have the sync pill in their page header; patients and owners get a floating one. */}
      {isAuthenticated && ['Owner', 'Patient'].includes(currentUser?.role) && <SyncStatus floating />}
    </Router>
    </AnalyticsProvider>
    </ProgressProvider>
    </MessagesProvider>
    </StreamProvider>
  )
}

export default App
