// Vercel's Hobby plan caps a deployment at 12 Serverless Functions, and this
// project outgrew that with one function per file under /api. This file is
// the ONLY function left — vercel.json rewrites every `/api/*` request to it
// (see the rewrite there for why: a `[...catchall].js` filename only matched
// a single path segment in Vercel's generated routing, so `/api/appointments/
// create` 404'd before reaching this file). The actual per-endpoint logic
// still lives in its own file under `_lib/routes/` (the leading underscore
// keeps `_lib` out of Vercel's function scan, same as the existing `_lib/`
// helpers), registered here as plain Express routes.
//
// Adding a new endpoint: drop a `_lib/routes/your-endpoint.js` exporting the
// same `(req, res) => {}` handler shape as before, then `app.all(...)` it
// below. No new file under /api, so no extra function.
import express from 'express'
import { securityHeaders, sameSiteOnly, sanitizeBody } from './_lib/hardening.js'
import { sanitizeQuery, apiGuard } from './_lib/guard.js'
import serverTime from './_lib/routes/server-time.js'
import system from './_lib/routes/system.js'
import systemHealth from './_lib/routes/system-health.js'
import { timing } from './_lib/health/collect.js'
import bookingsStart from './_lib/routes/bookings-start.js'
import bookingsItem from './_lib/routes/bookings-item.js'
import bookingsExpire from './_lib/routes/bookings-expire.js'
import paymentsItem from './_lib/routes/payments-item.js'
import paymentsAwaiting from './_lib/routes/payments-awaiting.js'
import therapistPayments from './_lib/routes/therapist-payments.js'
import therapistPatients, { registrationReceiptRoute } from './_lib/routes/therapist-patients.js'
import therapistAppointments from './_lib/routes/therapist-appointments.js'
import * as review from './_lib/routes/appointments-review.js'
import bookingFlow from './_lib/routes/booking-flow.js'
import stripeWebhook from './_lib/routes/stripe-webhook.js'

import createPaymentIntent from './_lib/routes/create-payment-intent.js'
import createSetupIntent from './_lib/routes/create-setup-intent.js'
import createSubscription from './_lib/routes/create-subscription.js'
import paymentHistory from './_lib/routes/payment-history.js'
import resetPassword from './_lib/routes/reset-password.js'
import sendAppointmentConfirmation from './_lib/routes/send-appointment-confirmation.js'
import sendAppointmentSms from './_lib/routes/send-appointment-sms.js'
import sendReceipt from './_lib/routes/send-receipt.js'
import sendTrialReminder from './_lib/routes/send-trial-reminder.js'
import setDefaultPaymentMethod from './_lib/routes/set-default-payment-method.js'
import tts from './_lib/routes/tts.js'
import verifyCredentials from './_lib/routes/verify-credentials.js'
import appointmentsCreate from './_lib/routes/appointments-create.js'
import appointmentsRespond from './_lib/routes/appointments-respond.js'
import appointmentsComplete from './_lib/routes/appointments-complete.js'
import recommendationsCollection from './_lib/routes/recommendations-collection.js'
import recommendationsItem from './_lib/routes/recommendations-item.js'
import recommendationsAction from './_lib/routes/recommendations-action.js'
import recommendationsExpire from './_lib/routes/recommendations-expire.js'
import appointmentsAvailability from './_lib/routes/appointments-availability.js'
import appointmentsTherapists from './_lib/routes/appointments-therapists.js'
import appointmentsTherapistSlots from './_lib/routes/appointments-therapist-slots.js'
import appointmentsTherapistList from './_lib/routes/appointments-therapist-list.js'
import patientsTherapistList from './_lib/routes/patients-therapist-list.js'
import streamToken from './_lib/routes/stream-token.js'
import syncPush from './_lib/routes/sync-push.js'
import syncPull from './_lib/routes/sync-pull.js'
import streamContact from './_lib/routes/stream-contact.js'
import streamContacts from './_lib/routes/stream-contacts.js'
import streamMessageLog from './_lib/routes/stream-message-log.js'
import streamCallLog from './_lib/routes/stream-call-log.js'
import emailsCollection from './_lib/routes/emails-collection.js'
import emailsUnreadCount from './_lib/routes/emails-unread-count.js'
import emailsItem from './_lib/routes/emails-item.js'
import emailsAttachment from './_lib/routes/emails-attachment.js'
import patientPhotosItem from './_lib/routes/patient-photos-item.js'
import authSignup from './_lib/routes/auth-signup.js'
import authVerifyOtp from './_lib/routes/auth-verify-otp.js'
import authResendOtp from './_lib/routes/auth-resend-otp.js'
import authLogin from './_lib/routes/auth-login.js'
import * as socialAuth from './_lib/routes/auth-social.js'
import authChangePassword from './_lib/routes/auth-change-password.js'
import sendResetOtp from './_lib/routes/send-reset-otp.js'
import verifyResetOtp from './_lib/routes/verify-reset-otp.js'
import auditLogs from './_lib/routes/audit-logs.js'
import setPassword from './_lib/routes/set-password.js'
import attendanceScan from './_lib/routes/attendance-scan.js'
import attendanceMe from './_lib/routes/attendance-me.js'
import attendanceAvailability from './_lib/routes/attendance-availability.js'
import attendanceAvailabilityMonth from './_lib/routes/attendance-availability-month.js'
import attendanceLeaveRequests from './_lib/routes/attendance-leave-requests.js'
import attendanceRemind from './_lib/routes/attendance-remind.js'
import ownerBillingBranches from './_lib/routes/owner-billing-branches.js'
import expensesRemind from './_lib/routes/expenses-remind.js'
import therapistAvailability from './_lib/routes/therapist-availability.js'
import notesTherapistList from './_lib/routes/notes-therapist-list.js'
import therapistPatientsNotes from './_lib/routes/therapist-patients-notes.js'
import ownerNoteSharing from './_lib/routes/owner-note-sharing.js'
import * as rescheduleRoutes from './_lib/routes/reschedule.js'
import notesPatientList from './_lib/routes/notes-patient-list.js'
import notesCreate from './_lib/routes/notes-create.js'
import notesItem from './_lib/routes/notes-item.js'
import notesOwnerSummary from './_lib/routes/notes-owner-summary.js'
import authVerifyLoginOtp from './_lib/routes/auth-verify-login-otp.js'
import authReauth from './_lib/routes/auth-reauth.js'
import authHeartbeat from './_lib/routes/auth-heartbeat.js'
import exercisesTherapistList from './_lib/routes/exercises-therapist-list.js'
import exercisesCreate from './_lib/routes/exercises-create.js'
import exercisesDelete from './_lib/routes/exercises-delete.js'
import badgesList from './_lib/routes/badges-list.js'
import badgesCreate from './_lib/routes/badges-create.js'
import badgesItem from './_lib/routes/badges-item.js'
import paoItemsList from './_lib/routes/pao-items-list.js'
import paoItemsCreate from './_lib/routes/pao-items-create.js'
import paoItemsItem from './_lib/routes/pao-items-item.js'
import paoHairList from './_lib/routes/pao-hair-list.js'
import paoHairCreate from './_lib/routes/pao-hair-create.js'
import paoHairItem from './_lib/routes/pao-hair-item.js'
import paoThemesList from './_lib/routes/pao-themes-list.js'
import paoThemesItem from './_lib/routes/pao-themes-item.js'
import gamesList from './_lib/routes/games-list.js'
import gamesAdminList from './_lib/routes/games-admin-list.js'
import patientProgress from './_lib/routes/patient-progress.js'
import therapistGamifiedOverview from './_lib/routes/therapist-gamified-overview.js'
import therapistGamifiedPatient from './_lib/routes/therapist-gamified-patient.js'
import ownerGamifiedOverview from './_lib/routes/owner-gamified-overview.js'
import ownerGamifiedPatient from './_lib/routes/owner-gamified-patient.js'
import ownerGamifiedNotify from './_lib/routes/owner-gamified-notify.js'
import ownerGamifiedLibrary from './_lib/routes/owner-gamified-library.js'
import ownerGameRequests from './_lib/routes/owner-game-requests.js'
import ownerGameRequestItem from './_lib/routes/owner-game-request-item.js'
import adminGameRequests from './_lib/routes/admin-game-requests.js'
import ownerLeaveRequests from './_lib/routes/owner-leave-requests.js'
import notifications from './_lib/routes/notifications.js'
import faq from './_lib/routes/faq.js'
import support from './_lib/routes/support.js'
import supportConfigRoute from './_lib/routes/support-config.js'
import adminSupport from './_lib/routes/admin-support.js'
import { withUpload as adminTickets } from './_lib/routes/admin-tickets.js'
import adminFaqs from './_lib/routes/admin-faqs.js'
import adminGames from './_lib/routes/admin-games.js'
import adminOutfits from './_lib/routes/admin-outfits.js'
import adminBadges from './_lib/routes/admin-badges.js'
import reports from './_lib/routes/reports.js'
import adminBuilder from './_lib/routes/admin-builder.js'
import adminBuilderAssets from './_lib/routes/admin-builder-assets.js'
import gamesAdminItem from './_lib/routes/games-admin-item.js'
import speechRecordingsCreate from './_lib/routes/speech-recordings-create.js'
import speechRecordingsList from './_lib/routes/speech-recordings-list.js'
import speechRecordingsItem from './_lib/routes/speech-recordings-item.js'
import speechRecordingsSummarize from './_lib/routes/speech-recordings-summarize.js'
import speechPhrasesCreate from './_lib/routes/speech-phrases-create.js'
import speechPhrasesList from './_lib/routes/speech-phrases-list.js'
import speechPhrasesItem from './_lib/routes/speech-phrases-item.js'
import speechMessagesCreate from './_lib/routes/speech-messages-create.js'
import speechMessagesList from './_lib/routes/speech-messages-list.js'
import speechMessagesItem from './_lib/routes/speech-messages-item.js'
import gameProgressComplete from './_lib/routes/game-progress-complete.js'
import gameProgressUnlocks from './_lib/routes/game-progress-unlocks.js'
import employeesCollection from './_lib/routes/employees-collection.js'
import employeesSendIdCard from './_lib/routes/employees-send-id-card.js'
import employeesApprove from './_lib/routes/employees-approve.js'
import employeesDocumentFile from './_lib/routes/employees-document-file.js'
import employeesPhoto from './_lib/routes/employees-photo.js'
import employeesItem from './_lib/routes/employees-item.js'
import * as staffDirectory from './_lib/routes/staff-directory.js'
import paymentMethodsRoute from './_lib/routes/payment-methods.js'
import * as staffOnboarding from './_lib/routes/staff-onboarding.js'
import branchesList from './_lib/routes/branches-list.js'
import adminDashboard from './_lib/routes/admin-dashboard.js'
import ownerPatients from './_lib/routes/owner-patients.js'
import ownerAppointments from './_lib/routes/owner-appointments.js'
import ownerCalendar from './_lib/routes/owner-calendar.js'
import ownerDashboard from './_lib/routes/owner-dashboard.js'
import {
  expensesCollection, expensesSummary, expensesPreviousBill, expenseItem, expenseMarkPaid, expenseVoid, expenseNextRent, expenseAttachments, expenseAttachmentFile, vendorsRoute,
} from './_lib/routes/owner-expenses.js'
import {
  clinicRoute, invoicesCollection, invoicesSummary, invoicePatients, invoiceItem, invoiceSend, invoiceRemind, invoiceMarkPaid, invoiceVoid, invoicePdf, patientBillableSessions,
} from './_lib/routes/owner-invoices.js'
import ownerReportsSummary from './_lib/routes/owner-reports-summary.js'
import ownerReportsExport from './_lib/routes/owner-reports-export.js'
import notesVoiceLog from './_lib/routes/notes-voice-log.js'
import adminPlans from './_lib/routes/admin-plans.js'
import adminPlanItem from './_lib/routes/admin-plan-item.js'
import adminPlanArchive from './_lib/routes/admin-plan-archive.js'
import plansPublic from './_lib/routes/plans-public.js'
import * as meSub from './_lib/routes/me-subscription.js'
import * as subQr from './_lib/routes/subscription-qr.js'
import meProfile from './_lib/routes/me-profile.js'
import { requireFeature } from './_lib/entitlements.js'
import adminPlanFeatures from './_lib/routes/admin-plan-features.js'
import adminPlanSubscribers from './_lib/routes/admin-plan-subscribers.js'
import adminBranches from './_lib/routes/admin-branches.js'
import adminBranchItem from './_lib/routes/admin-branch-item.js'
import adminBranchOwners from './_lib/routes/admin-branch-owners.js'
import branchManagers, { managerInvite } from './_lib/routes/branch-managers.js'
import branchesSecretary from './_lib/routes/branches-secretary.js'
import * as profileRoutes from './_lib/routes/profile.js'
import * as patientHomeRoutes from './_lib/routes/patient-home.js'
import * as maintenanceRoutes from './_lib/routes/maintenance.js'
import { maintenanceGate } from './_lib/maintenanceGate.js'
import { scopeGuard } from './_lib/viewAs.js'
import superAdmin from './_lib/routes/super-admin.js'
import paoProfile from './_lib/routes/pao-profile.js'
import paoBadges from './_lib/routes/pao-badges.js'
import paoWardrobe from './_lib/routes/pao-wardrobe.js'
import paoEquip from './_lib/routes/pao-equip.js'
import paoEquipTheme from './_lib/routes/pao-equip-theme.js'
import paoSeen from './_lib/routes/pao-seen.js'
import paoHub from './_lib/routes/pao-hub.js'
import paoStyles from './_lib/routes/pao-styles.js'
import paoStylesSelect from './_lib/routes/pao-styles-select.js'
import paoStylesClear from './_lib/routes/pao-styles-clear.js'
import * as gamePlans from './_lib/routes/game-plans.js'
import patientAssignedExercises from './_lib/routes/patient-assigned-exercises.js'
import * as homePractice from './_lib/routes/home-practice.js'
import * as homeSets from './_lib/routes/home-sets.js'
import clinicPlan from './_lib/routes/clinic-plan.js'
import * as noteShares from './_lib/routes/note-shares.js'
import gameSessionsStart from './_lib/routes/game-sessions-start.js'
import gameSessionsAbandon from './_lib/routes/game-sessions-abandon.js'
import gameSessionsComplete from './_lib/routes/game-sessions-complete.js'
import gamesByName from './_lib/routes/games-by-name.js'
import spotScenes from './_lib/routes/spot-scenes.js'
import activitiesPlayers from './_lib/routes/activities-players.js'
import activitiesSessionCurrent from './_lib/routes/activities-session-current.js'
import activitiesSessionStart from './_lib/routes/activities-session-start.js'
import activitiesSessionEnd from './_lib/routes/activities-session-end.js'

const app = express()

// Each handler reads `req.body` the way Vercel's built-in Node functions
// populated it — express.json() reproduces that for JSON requests.
// Default express.json() limit (100kb) is too small for a booking that
// includes a compressed profile photo (a base64 data URL, ~30-160KB) — see
// the photo upload box on step 1 of the booking form.
app.use(securityHeaders) // Helmet: nosniff, no framing, HSTS ...
app.use(sameSiteOnly) // changes must come from our own site (or ALLOWED_ORIGINS)
// Stripe's webhook needs the RAW body (its signature is checked against the exact bytes), so it is mounted
// before the JSON parser.
app.post('/api/stripe/webhook', express.raw({ type: 'application/json', limit: '1mb' }), stripeWebhook)
app.use(express.json({ limit: '3mb' }))
app.use(timing) // System Health: per-minute request timing rollups (counts only, no bodies)
app.use(sanitizeBody) // drop $operators from request bodies
app.use(sanitizeQuery) // ...and from the URL query string (?email[$ne]=x)
app.use(maintenanceGate) // during system maintenance: 503 for everyone except sign-in/out, status, health, Super Admins and test accounts
app.use(scopeGuard) // Super Admin view-as / module / sandbox sessions: read-only (423), hard blocks (403), sandbox database, muted mail
app.use(apiGuard) // default deny: every route needs a sign-in unless listed as public in _lib/guard.js
app.all('/api/super-admin/:a', superAdmin) // Open modules (Super Admin only)
app.all('/api/super-admin/:a/:b', superAdmin)
app.get('/api/health', maintenanceRoutes.healthCheck)
app.get('/api/maintenance/status', maintenanceRoutes.maintenanceStatus) // public: active, title, start, end, message only
app.get('/api/maintenance/me', maintenanceRoutes.maintenanceMe)
app.all('/api/admin/system-health', systemHealth) // Super Admin: service health, MongoDB, security, alerts (?action=)
app.all('/api/system', system) // System downtime: status, schedule, start-now, cancel, extend, end ... (?action=)
app.all('/api/server-time', serverTime) // the server's date for the note form
// Online booking + payment: hold the slot first, confirm only after the payment is verified on the server.
app.all('/api/bookings/start', bookingsStart)
app.all('/api/bookings/expire-holds', bookingsExpire)
app.all('/api/bookings/:id/:action', bookingsItem)
app.get('/api/payment-methods', paymentMethodsRoute) // online payment: the enabled GCash / Maya QR codes
app.all('/api/payments/awaiting-verification', paymentsAwaiting)
app.all('/api/payments/:id/:action', paymentsItem)
app.all('/api/payments/:id', paymentsItem)
app.all('/api/booking-flow', bookingFlow) // Owner payment check -> therapist accept (?action=)
app.all('/api/therapist/requests', review.requests)
app.all('/api/appointments/:id/payment/:action', review.payment)
app.all('/api/appointments/:id/accept', review.accept)
app.all('/api/appointments/:id/decline', review.decline)
app.all('/api/appointments/:id/emails', review.emails)
app.all('/api/appointments/:id/emails/:action', review.emails)
app.all('/api/therapist/payments', therapistPayments)
app.all('/api/therapist/payments/:id/:action', therapistPayments)

app.all('/api/create-payment-intent', createPaymentIntent)
app.all('/api/create-setup-intent', createSetupIntent)
app.all('/api/create-subscription', createSubscription)
app.all('/api/payment-history', paymentHistory)
app.all('/api/reset-password', resetPassword)
app.all('/api/send-appointment-confirmation', sendAppointmentConfirmation)
app.all('/api/send-appointment-sms', sendAppointmentSms)
app.all('/api/send-receipt', sendReceipt)
app.all('/api/send-trial-reminder', sendTrialReminder)
app.all('/api/set-default-payment-method', setDefaultPaymentMethod)
app.all('/api/tts', requireFeature('text_to_speech'), tts)
app.all('/api/verify-credentials', verifyCredentials)
app.all('/api/appointments/create', appointmentsCreate)
app.all('/api/appointments/:id/respond', appointmentsRespond)
app.all('/api/appointments/:id/complete', appointmentsComplete)
// Literal paths before the :id routes so "expire" isn't read as an id.
app.all('/api/recommendations/expire', recommendationsExpire)
app.all('/api/recommendations/:id/:action', recommendationsAction)
app.all('/api/recommendations/:id', recommendationsItem)
app.all('/api/recommendations', recommendationsCollection)
app.all('/api/appointments/availability', appointmentsAvailability)
app.all('/api/appointments/therapists', appointmentsTherapists)
app.all('/api/appointments/therapist-slots', appointmentsTherapistSlots)
app.all('/api/appointments/therapist-list', appointmentsTherapistList)
app.all('/api/patients/therapist-list', patientsTherapistList)
app.all('/api/sync/push', syncPush) // offline sync: see _lib/syncRules.js
app.all('/api/sync/pull', syncPull)
app.all('/api/stream/token', streamToken)
app.all('/api/stream/contact', streamContact)
app.all('/api/stream/contacts', streamContacts)
app.all('/api/stream/message-log', streamMessageLog)
app.all('/api/stream/call-log', streamCallLog)
// Static-segment routes before their sibling :id route, or "unread-count"
// gets read as an email id (same ordering gotcha as elsewhere in this file).
app.all('/api/emails/unread-count', emailsUnreadCount)
app.all('/api/emails/:id/attachments/:index', emailsAttachment)
app.all('/api/emails/:id', emailsItem)
app.all('/api/emails', emailsCollection)
app.all('/api/patient-photos/:publicId', patientPhotosItem)
app.all('/api/auth/signup', authSignup)
app.all('/api/auth/verify-otp', authVerifyOtp)
app.all('/api/auth/resend-otp', authResendOtp)
app.all('/api/auth/login', authLogin)
app.all('/api/auth/verify-login-otp', authVerifyLoginOtp)
app.all('/api/auth/reauth', authReauth)
app.all('/api/auth/heartbeat', authHeartbeat)
app.all('/api/auth/logout', authReauth)
app.all('/api/auth/change-password', authChangePassword)
app.all('/api/auth/send-reset-otp', sendResetOtp)
app.all('/api/auth/verify-reset-otp', verifyResetOtp)
app.all('/api/auth/social-signup', socialAuth.socialSignup) // Continue with Google / Facebook: see _lib/socialAuth.js
app.all('/api/auth/link', socialAuth.linkProvider)
app.all('/api/auth/google', socialAuth.providerLogin('google'))
app.all('/api/auth/facebook', socialAuth.providerLogin('facebook'))
app.all('/api/audit-logs', auditLogs)
app.all('/api/set-password/:token', setPassword)
app.all('/api/attendance/scan', attendanceScan)
app.all('/api/attendance/me', attendanceMe)
app.all('/api/attendance/availability', attendanceAvailability)
app.all('/api/attendance/availability-month', attendanceAvailabilityMonth)
app.all('/api/attendance/leave-requests', attendanceLeaveRequests)
app.all('/api/attendance/remind', attendanceRemind)
app.all('/api/expenses/remind', expensesRemind) // daily cron, locked behind CRON_SECRET
app.all('/api/therapist/availability', therapistAvailability)
app.all('/api/therapist/availability/:date', therapistAvailability)
app.all('/api/therapist/availability/:date/undo', therapistAvailability)
app.all('/api/clinic/plan', clinicPlan)
app.all('/api/therapists/available', noteShares.therapistsAvailable)
app.all('/api/note-shares/shared-with-me', noteShares.sharedWithMe)
app.all('/api/note-shares/by-me', noteShares.sharesByMe)
app.all('/api/note-shares/:id/log', noteShares.sharesLog)
app.all('/api/note-shares/:id/context', noteShares.sharesContext)
app.all('/api/note-shares/:id/accept', (req, res) => { req.params.action = 'accept'; return noteShares.sharesRespond(req, res) })
app.all('/api/note-shares/:id/hand-back', (req, res) => { req.params.action = 'hand-back'; return noteShares.sharesRespond(req, res) })
app.all('/api/note-shares/:id/decline', (req, res) => { req.params.action = 'decline'; return noteShares.sharesRespond(req, res) })
app.all('/api/note-shares/:id', noteShares.sharesItem)
app.all('/api/note-shares', noteShares.sharesCollection)
app.all('/api/notes/therapist-list', notesTherapistList)
app.all('/api/notes/patient-list', notesPatientList)
app.all('/api/notes/create', notesCreate)
app.all('/api/notes/owner-summary', notesOwnerSummary) // static segments before :id
app.all('/api/notes/voice-access', notesVoiceLog)
app.all('/api/notes/:noteId/voice-log/export', notesVoiceLog)
app.all('/api/notes/:noteId/voice-log', notesVoiceLog)
app.all('/api/notes/:id/:action', notesItem)
app.all('/api/notes/:id', notesItem)
app.all('/api/exercises/therapist-list', exercisesTherapistList)
app.all('/api/exercises/create', exercisesCreate)
app.all('/api/exercises/:id', exercisesDelete)
app.all('/api/badges/list', badgesList)
app.all('/api/badges/create', badgesCreate)
app.all('/api/badges/:id', badgesItem)
app.all('/api/patient/progress', patientProgress)
app.all('/api/patient/home', patientHomeRoutes.home) // Patient Home page
app.all('/api/patient/onboarding/complete', patientHomeRoutes.onboardingComplete)
app.all('/api/patient/appointments/:id/ics', patientHomeRoutes.ics)
app.all('/api/therapist/gamified/overview', therapistGamifiedOverview)
app.all('/api/therapist/gamified/patients/:patientId', therapistGamifiedPatient)
app.all('/api/owner/gamified/overview', ownerGamifiedOverview)
app.all('/api/owner/gamified/patients/:patientId', ownerGamifiedPatient)
app.all('/api/owner/gamified/notify', ownerGamifiedNotify)
app.all('/api/owner/gamified/library', ownerGamifiedLibrary)
app.all('/api/owner/game-requests/:id/file', ownerGameRequestItem)
app.all('/api/owner/game-requests/:id', ownerGameRequestItem)
app.all('/api/owner/game-requests', ownerGameRequests)
app.all('/api/admin/game-requests/:id/:action', adminGameRequests)
app.all('/api/admin/game-requests/:id', adminGameRequests)
app.all('/api/admin/game-requests', adminGameRequests)
app.all('/api/owner/leave-requests', ownerLeaveRequests)
app.all('/api/notifications', notifications)
app.all('/api/faq/quick', faq)
app.all('/api/faq/ask', faq)
app.all('/api/faq/:id/feedback', faq)
app.all('/api/support/config', supportConfigRoute)
app.all('/api/support/tickets/:id/status', support)
app.all('/api/support/tickets/:id/messages', support)
app.all('/api/support/tickets/:id', support)
app.all('/api/support/tickets', support)
app.all('/api/support/attachments/:messageId/:index', support)
app.all('/api/admin/tickets/stats', adminTickets)
app.all('/api/admin/tickets/:id/replies', adminTickets)
app.all('/api/admin/tickets/:id/resolution-notes', adminTickets)
app.all('/api/admin/tickets/:id/resolve', adminTickets)
app.all('/api/admin/tickets/:id/reopen', adminTickets)
app.all('/api/admin/tickets/:id', adminTickets)
app.all('/api/admin/tickets', adminTickets)
app.all('/api/admin/support/stats', adminSupport)
app.all('/api/admin/support/attachments/:messageId/:index', adminSupport)
app.all('/api/admin/support/tickets/:id/messages', adminSupport)
app.all('/api/admin/support/tickets/:id', adminSupport)
app.all('/api/admin/support/tickets', adminSupport)
app.all('/api/admin/faqs/misses', adminFaqs)
app.all('/api/admin/faqs/:id', adminFaqs)
app.all('/api/admin/faqs', adminFaqs)
app.all('/api/reports/:type/:sub', reports)
app.all('/api/reports/:type', reports)
app.all('/api/admin/badges/:sub', adminBadges)
app.all('/api/admin/badges', adminBadges)
app.all('/api/admin/outfits/:sub', adminOutfits)
app.all('/api/admin/outfits', adminOutfits)
app.all('/api/admin/games/overview', adminGames)
app.all('/api/admin/games/:id/:action', adminGames)
app.all('/api/admin/games/:id', adminGames)
app.all('/api/admin/builder/assets', adminBuilderAssets)
app.all('/api/game-assets/:assetId', adminBuilderAssets)
app.all('/api/admin/builder/games/:id/:action', adminBuilder)
app.all('/api/admin/builder/games/:id', adminBuilder)
app.all('/api/admin/builder/games', adminBuilder)
app.all('/api/pao-items/list', paoItemsList)
app.all('/api/pao-items/create', paoItemsCreate)
app.all('/api/pao-items/:id', paoItemsItem)
app.all('/api/pao-hair/list', paoHairList)
app.all('/api/pao-hair/create', paoHairCreate)
app.all('/api/pao-hair/:id', paoHairItem)
app.all('/api/pao-themes/list', paoThemesList)
app.all('/api/pao-themes/:code', paoThemesItem)
app.all('/api/home-practice-plans', homePractice.homePlansCollection)
app.all('/api/home-practice-plans/:id', homePractice.homePlansItem)
app.all('/api/patients/:id/home-practice', homePractice.patientHomePractice)
app.all('/api/patients/:id/home-practice/remind', homePractice.homePracticeRemind)
app.all('/api/home-practice/me', homePractice.homePracticeMe)
app.all('/api/therapist/patients-notes', therapistPatientsNotes)
app.all('/api/owner/note-sharing', ownerNoteSharing)
app.all('/api/reschedule/appointments/:id/:action', rescheduleRoutes.staffAction)
app.all('/api/reschedule/appointments/:id', rescheduleRoutes.staffAction)
app.all('/api/reschedule/requests/:id/therapists', rescheduleRoutes.guardianTherapists)
app.all('/api/reschedule/requests/:id/slots', rescheduleRoutes.guardianSlots)
app.all('/api/reschedule/requests/:id/confirm', rescheduleRoutes.guardianConfirm)
app.all('/api/reschedule/requests', rescheduleRoutes.guardianList)
app.all('/api/therapist/patients/:id/home-practice-stats', homeSets.homeSetStats)
app.all('/api/therapist/patients/:id/home-sets', homeSets.homeSetsOfPatient)
app.all('/api/therapist/home-sets', homeSets.homeSetsOverview)
app.all('/api/therapist/home-sets/games', homeSets.homeSetsGames)
app.all('/api/therapist/home-sets/assign', homeSets.homeSetsAssign)
app.all('/api/therapist/home-sets/undo', homeSets.homeSetsUndo)
app.all('/api/therapist/home-sets/dismiss', homeSets.homeSetsDismiss)
app.all('/api/therapist/home-sets/toggle', homeSets.homeSetsToggle)
app.all('/api/therapist/home-sets/note-context', homeSets.homeSetsNoteContext)
app.all('/api/therapist/home-sets/note-review', homeSets.homeSetsNoteReview)
app.all('/api/therapist/home-sets/note-redraft', homeSets.homeSetsNoteRedraft)
app.all('/api/therapist/home-sets/:id/recommendation', homeSets.homeSetsRecommendation)
// My Patients (after the more specific /api/therapist/patients/:id/home-* routes above)
app.all('/api/therapist/registration-payments/:id/receipt', registrationReceiptRoute)
app.all('/api/therapist/appointments/:id/:action', therapistAppointments)
app.all('/api/therapist/appointments/:id', therapistAppointments)
app.all('/api/therapist/appointments', therapistAppointments)
app.all('/api/therapist/patients/:id/:action', therapistPatients)
app.all('/api/therapist/patients/:id', therapistPatients)
app.all('/api/therapist/patients', therapistPatients)
app.all('/api/therapist/today', gamePlans.therapistToday)
app.all('/api/therapist/games', gamePlans.therapistGames)
app.all('/api/game-plans', gamePlans.plansCollection)
app.all('/api/therapist/game-plans/live', gamePlans.therapistLive)
app.all('/api/therapist/game-plans/history', gamePlans.plansHistory)
app.all('/api/game-plans/:id/events', gamePlans.planEvents)
app.all('/api/game-plans/:id/:action', gamePlans.plansAction)
app.all('/api/game-plans/:id', gamePlans.plansItem)
app.all('/api/patient/game-plan/today', gamePlans.patientToday)
app.all('/api/patient/game-access', gamePlans.patientGameAccess)
app.all('/api/patient/assigned-exercises', patientAssignedExercises)
app.all('/api/games/list', gamesList)
app.all('/api/games/by-name', gamesByName) // must come before /api/games/:gameId, or "by-name" is read as an id
app.all('/api/spot-scenes', spotScenes)
app.all('/api/games', gamesAdminList)
app.all('/api/games/:gameId', gamesAdminItem)
app.use('/api/speech-recordings', requireFeature('voice_to_text')) // Silver and up
app.all('/api/speech-recordings/create', speechRecordingsCreate)
app.all('/api/speech-recordings/list', speechRecordingsList)
app.all('/api/speech-recordings/:id/summarize', speechRecordingsSummarize)
app.all('/api/speech-recordings/:id', speechRecordingsItem)
app.all('/api/speech-phrases/create', speechPhrasesCreate)
app.all('/api/speech-phrases/list', speechPhrasesList)
app.all('/api/speech-phrases/:id', speechPhrasesItem)
app.all('/api/speech-messages/create', speechMessagesCreate)
app.all('/api/speech-messages/list', speechMessagesList)
app.all('/api/speech-messages/:id', speechMessagesItem)
app.all('/api/game-progress/complete', gameProgressComplete)
app.all('/api/game-progress/unlocks', gameProgressUnlocks)

// More specific literal paths registered before the `:id` catch-all below,
// so e.g. POST /api/employees/send-id-card can't be swallowed by it.
app.all('/api/employees/send-id-card', employeesSendIdCard)
app.all('/api/employees/:id/approve', employeesApprove)
app.all('/api/employees/:id/documents/:key/file', employeesDocumentFile)
app.all('/api/employees/:id/photo', employeesPhoto)
app.all('/api/employees/:id', employeesItem)
app.all('/api/employees', employeesCollection)
// Add New Staff step 3: the new hire uploads their own documents (see _lib/staffOnboarding.js).
app.all('/api/owner/staff/:id/invite', staffOnboarding.ownerInvite)
app.all('/api/owner/staff/:id/documents', staffOnboarding.ownerDocuments)
app.all('/api/owner/staff/:id/documents/:type/view', staffOnboarding.ownerDocumentView)
app.all('/api/owner/staff/:id/documents/:type/request-replace', staffOnboarding.ownerRequestReplace)
app.all('/api/owner/staff/:id/documents/:type', staffOnboarding.ownerUploadOnBehalf)
app.all('/api/owner/staff/:id/finish', staffOnboarding.ownerFinish)
app.all('/api/owner/staff-drafts/:draftId/documents/:type/view', staffOnboarding.draftDocumentView)
app.all('/api/owner/staff-drafts/:draftId/documents/:type', staffOnboarding.draftDocument)
app.all('/api/owner/staff-drafts/:draftId', staffOnboarding.draftDiscard)
app.all('/api/me/onboarding', staffOnboarding.meOnboarding)
app.all('/api/me/onboarding/password', staffOnboarding.meOnboardingPassword)
app.all('/api/me/documents/submit', staffOnboarding.meDocumentsSubmit) // before /:type
app.all('/api/me/documents/:type', staffOnboarding.meDocumentUpload)
app.all('/api/staff-invite/accept', staffOnboarding.inviteAccept)
app.all('/api/staff-invite/request-new', staffOnboarding.inviteRequestNew)
app.all('/api/staff-files/:token', staffOnboarding.staffFile)
// Owner > Staff page. Literal paths first so "applications" is not read as an :id.
app.all('/api/staff/applications/:id/approve', staffDirectory.applicationApprove)
app.all('/api/staff/applications/:id/request-upload', staffDirectory.applicationRequestUpload)
app.all('/api/staff/applications/:id/remind', staffDirectory.applicationRemind)
app.all('/api/staff/applications', staffDirectory.applicationList)
app.all('/api/staff/:id/documents', staffDirectory.staffDocuments)
app.all('/api/staff/:id/archive', staffDirectory.staffArchive)
app.all('/api/staff/:id/delete-check', staffDirectory.staffDeleteCheck)
app.all('/api/staff/:id/permanent', staffDirectory.staffDelete)
app.all('/api/staff/:id', staffDirectory.staffItem)
app.all('/api/staff', staffDirectory.staffList)
app.all('/api/branches', branchesList)
app.all('/api/admin/dashboard', adminDashboard)
app.all('/api/owner/patients', ownerPatients)
app.all('/api/owner/appointments', ownerAppointments)
app.all('/api/owner/calendar/exceptions/reopen', ownerCalendar)
app.all('/api/owner/calendar/exceptions', ownerCalendar)
app.all('/api/owner/calendar/day', ownerCalendar)
app.all('/api/owner/calendar', ownerCalendar)
app.all('/api/owner/dashboard', ownerDashboard)
// Owner finance: expenses + vendors (static segments are registered before /:id)
app.all('/api/owner/expenses/summary', expensesSummary)
app.all('/api/owner/expenses/previous-bill', expensesPreviousBill)
app.all('/api/owner/expenses/:id/mark-paid', expenseMarkPaid)
app.all('/api/owner/expenses/:id/void', expenseVoid)
app.all('/api/owner/expenses/:id/next-rent', expenseNextRent)
app.all('/api/owner/expenses/:id/attachments/:index', expenseAttachmentFile)
app.all('/api/owner/expenses/:id/attachments', expenseAttachments)
app.all('/api/owner/expenses/:id', expenseItem)
app.all('/api/owner/expenses', expensesCollection)
app.all('/api/owner/vendors', vendorsRoute)
app.all('/api/owner/clinic', clinicRoute)
app.all('/api/owner/billing/branches/:id', ownerBillingBranches)
app.all('/api/owner/billing/branches', ownerBillingBranches)
app.all('/api/owner/invoices/summary', invoicesSummary)
app.all('/api/owner/invoices/patients', invoicePatients)
app.all('/api/owner/invoices/:id/send', invoiceSend)
app.all('/api/owner/invoices/:id/remind', invoiceRemind)
app.all('/api/owner/invoices/:id/mark-paid', invoiceMarkPaid)
app.all('/api/owner/invoices/:id/void', invoiceVoid)
app.all('/api/owner/invoices/:id/pdf', invoicePdf)
app.all('/api/owner/invoices/:id', invoiceItem)
app.all('/api/owner/invoices', invoicesCollection)
app.all('/api/owner/patients/:id/billable-sessions', patientBillableSessions)
app.all('/api/owner/reports/summary', ownerReportsSummary)
app.all('/api/owner/reports/:module/export', ownerReportsExport)
app.get('/api/me/entitlements', meSub.entitlementsRoute) // the clinic's plan for ANY role, resolved on the server
app.get('/api/me/subscription', meSub.subscriptionRoute)
app.all('/api/me/profile', meProfile) // the signed-in person's own profile (name, photo, ...)
app.post('/api/owner/subscription/confirm', meSub.confirmRoute)
app.post('/api/owner/subscription/trial', meSub.trialRoute)
app.post('/api/owner/subscription/cancel', meSub.cancelRoute)
app.get('/api/owner/subscription/payment-methods', subQr.ownerMethodsRoute) // TherapyPro's QR codes + the plan price
app.get('/api/owner/subscription/qr', subQr.ownerGetRoute) // paying the plan by GCash / Maya QR
app.post('/api/owner/subscription/qr', subQr.ownerSubmitRoute)
app.get('/api/admin/subscription-payments', subQr.adminListRoute)
app.get('/api/admin/subscription-payments/:id/receipt', subQr.adminReceiptRoute)
app.post('/api/admin/subscription-payments/:id/:action', subQr.adminDecideRoute)
app.get('/api/plans', plansPublic) // Owner-facing: Live (and the caller's Beta) plans only
app.all('/api/admin/plans/subscribers', adminPlanSubscribers)
app.all('/api/admin/plans/:id/archive', adminPlanArchive)
app.all('/api/admin/plans/:id', adminPlanItem)
app.all('/api/admin/plans', adminPlans)
app.all('/api/admin/plan-features/:id', adminPlanFeatures)
app.all('/api/admin/plan-features', adminPlanFeatures)
app.all('/api/admin/branch-owners', adminBranchOwners)
app.all('/api/admin/branches/:id', adminBranchItem)
app.all('/api/admin/branches', adminBranches)
app.all('/api/branches/:id/secretary', branchesSecretary) // assign / change / remove the branch secretary
app.all('/api/branch-managers', branchManagers) // assign / invite / remove branch Managers (?action=)
app.all('/api/manager-invite', managerInvite) // public: accept an emailed Manager invite
// Owner / Manager "My Profile"
app.all('/api/profile', profileRoutes.myProfile)
app.all('/api/profile/photo', profileRoutes.photo)
app.all('/api/profile/email-change', profileRoutes.emailChange)
app.all('/api/profile/email-confirm', profileRoutes.emailConfirm) // public: emailed one-time link
app.all('/api/profile-photos/:id', profileRoutes.photoFile) // public image

// Pao progression (XP, levels, stats, badges, wardrobe unlocks).
app.all('/api/pao', paoProfile)
app.all('/api/pao/badges', paoBadges)
app.all('/api/pao/wardrobe', paoWardrobe)
app.all('/api/pao/equip', paoEquip)
app.all('/api/pao/equip-theme', paoEquipTheme)
app.all('/api/pao/seen', paoSeen)
app.all('/api/pao/hub', paoHub)
app.all('/api/pao/styles', paoStyles)
app.all('/api/pao/styles/select', paoStylesSelect)
app.all('/api/pao/styles/clear', paoStylesClear)
app.all('/api/games/:gameId/sessions', gameSessionsStart)
app.all('/api/sessions/:id/abandon', gameSessionsAbandon)
app.all('/api/sessions/:id/complete', gameSessionsComplete)

// "Who is playing today?" activity sessions.
app.all('/api/activities/players', activitiesPlayers)
app.all('/api/activities/session/current', activitiesSessionCurrent)
app.all('/api/activities/session', activitiesSessionStart)
app.all('/api/activities/session/:id/end', activitiesSessionEnd)

app.use((req, res) => res.status(404).json({ error: 'Not found' }))

export default app
