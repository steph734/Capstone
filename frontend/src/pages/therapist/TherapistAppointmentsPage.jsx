import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import TherapistPageShell from './TherapistPageShell'
import { getTherapistMenuItems } from './therapistSidebarConfig'
import RecommendSessionModal from '../../components/RecommendSessionModal'
import { manilaDateKey } from '../../utils/manilaTime'
import AddPatientModal from './patients/AddPatientModal'
import MessageGuardianModal from './patients/MessageGuardianModal'
import { patientsApi } from './patients/api'
import './patients/PatientsPage.css'
import { apptApi } from './appointments/api'
import { Toast } from './appointments/ui'
import StatCards from './appointments/StatCards'
import SessionCalendar from './appointments/SessionCalendar'
import SelectedDayPanel from './appointments/SelectedDayPanel'
import RequestsToReview from './appointments/RequestsToReview'
import RequestsModal from './appointments/RequestsModal'
import AppointmentsList from './appointments/AppointmentsList'
import { ViewModal, CompleteModal, ArchiveModal, RecommendPrompt } from './appointments/Dialogs'
import { monthKey, shiftMonth, shortDay } from './appointments/format'
import { db } from '../../offline/db'
import { watch } from '../../offline/repo'
import { BulkRestoreModal, BulkDeleteApptModal } from './appointments/BulkDialogs'
import RescheduleRequestModals, { RescheduleAskModal } from './appointments/RescheduleRequestModals'
import './appointments/appointments.css'

const PAGE_SIZE = 7

// A request that fails keeps the last good data on screen and shows a Retry next to it.
function useLoad(fetcher, deps) {
  const [s, setS] = useState({ data: null, error: '', loading: true })
  const seq = useRef(0)
  const load = useCallback(async () => {
    const n = ++seq.current
    setS((v) => ({ ...v, loading: true, error: '' }))
    try { const data = await fetcher(); if (n === seq.current) setS({ data, error: '', loading: false }) } catch (e) { if (n === seq.current) setS((v) => ({ ...v, error: e.message || 'Could not load this.', loading: false })) }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  useEffect(() => { load() }, [load])
  return [s, load]
}

export default function TherapistAppointmentsPage({ user, onLogout, betaTier }) {
  const navigate = useNavigate()
  const today = manilaDateKey()
  const [month, setMonth] = useState(monthKey(today))
  const [selected, setSelected] = useState(today)
  const [tab, setTab] = useState('active')
  const [status, setStatus] = useState('All')
  const [search, setSearch] = useState('')
  const [q, setQ] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [page, setPage] = useState(1)
  const [toast, setToast] = useState('')
  const [dlg, setDlg] = useState(null) // { type, appt?, id? }
  const [urlParams] = useSearchParams()
  const requestFromLink = urlParams.get('request') // the email and the bell link to /therapist/appointments?request=<id> (login required)
  useEffect(() => { if (requestFromLink && /^[a-f0-9]{24}$/i.test(requestFromLink)) setDlg({ type: 'requests', id: requestFromLink }) }, [requestFromLink])
  const [rec, setRec] = useState(null) // the appointment a recommendation is being written for
  const [newOpen, setNewOpen] = useState(false)
  const [newInfo, setNewInfo] = useState(null)
  // Archived tab: picked appointments (id -> appointment), the last one clicked (Shift+click range) and the open bulk dialog.
  const [sel, setSel] = useState(() => new Map())
  const lastPick = useRef(null)
  const [bulk, setBulk] = useState(null) // { type: 'restore' | 'delete', items }

  useEffect(() => { const t = setTimeout(() => { setQ(search.trim()); setPage(1) }, 300); return () => clearTimeout(t) }, [search]) // search runs on the server, debounced
  const showToast = useCallback((t) => { setToast(t); setTimeout(() => setToast(''), 3200) }, [])
  // Changes made offline that the server has not applied yet: appointment id -> action. Such an appointment
  // shows "Waiting to sync" and cannot be changed again until the server has answered.
  const [waiting, setWaiting] = useState(() => new Map())
  useEffect(() => {
    const sub = watch(() => db.appointmentChanges.where('syncStatus').equals('pending').toArray(), (rows) => setWaiting(new Map((rows || []).map((r) => [r.appointment_id, r.action]))))
    return () => sub.unsubscribe()
  }, [])

  const [sum, loadSum] = useLoad(() => apptApi.summary(), [])
  const [cal, loadCal] = useLoad(() => apptApi.calendar(month), [month])
  const [day, loadDay] = useLoad(() => apptApi.day(selected), [selected])
  const [reqs, loadReqs] = useLoad(() => apptApi.requests(), [])
  const [list, loadList] = useLoad(() => apptApi.list({ tab, status: status === 'All' ? '' : status, q, from, to, page, pageSize: PAGE_SIZE }), [tab, status, q, from, to, page])

  useEffect(() => { setSel(new Map()); lastPick.current = null }, [tab, status, q, from, to])
  useEffect(() => {
    if (!sel.size) return undefined
    const esc = (e) => { if (e.key === 'Escape' && !document.querySelector('[role="dialog"]')) setSel(new Map()) }
    document.addEventListener('keydown', esc)
    return () => document.removeEventListener('keydown', esc)
  }, [sel.size])

  const refreshAll = useCallback(() => { loadSum(); loadCal(); loadDay(); loadReqs(); loadList() }, [loadSum, loadCal, loadDay, loadReqs, loadList])
  // When a change made offline has been answered by the server (applied or refused), show the real data.
  const waitingCount = useRef(0)
  useEffect(() => { if (waiting.size < waitingCount.current) refreshAll(); waitingCount.current = waiting.size }, [waiting]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { // a guardian may have sent new proof: look again when the tab comes back
    const on = () => { if (document.visibilityState === 'visible') { loadReqs(); loadSum() } }
    document.addEventListener('visibilitychange', on); window.addEventListener('focus', on)
    return () => { document.removeEventListener('visibilitychange', on); window.removeEventListener('focus', on) }
  }, [loadReqs, loadSum])

  const items = list.data?.items
  const toggleOne = (a, e) => {
    setSel((m) => {
      const n = new Map(m); const shown = items || []
      if (e?.shiftKey && lastPick.current) {
        const i = shown.findIndex((x) => x.id === lastPick.current); const j = shown.findIndex((x) => x.id === a.id)
        if (i >= 0 && j >= 0) { for (const x of shown.slice(Math.min(i, j), Math.max(i, j) + 1)) n.set(x.id, x); return n }
      }
      if (n.has(a.id)) n.delete(a.id); else n.set(a.id, a)
      return n
    })
    lastPick.current = a.id
  }
  const togglePage = () => setSel((m) => ((items || []).length && (items || []).every((a) => m.has(a.id)) ? new Map() : new Map((items || []).map((a) => [a.id, a]))))
  const selectEvery = async () => {
    try {
      const d = await apptApi.list({ tab: 'archived', status: status === 'All' ? '' : status, q, from, to, page: Math.ceil((list.data?.total || 1) / 20), pageSize: 20 })
      setSel(new Map(d.items.map((a) => [a.id, a])))
    } catch (e) { showToast(e.message || 'Could not select them all.') }
  }
  const failedOnly = (out) => setSel((m) => new Map([...m].filter(([id]) => out.failed.some((f) => f.id === id))))
  const afterRestore = (out) => {
    setBulk(null); failedOnly(out); refreshAll()
    const byId = new Map([...(items || []), ...sel.values()].map((a) => [a.id, a]))
    const why = out.failed.slice(0, 2).map((f) => `${shortDay(byId.get(f.id)?.date || '')}: ${f.message}`).join(' ')
    if (!out.ok.length) showToast(`Could not restore. ${why}`)
    else showToast(out.failed.length ? `${out.ok.length} restored, ${out.failed.length} could not be restored. ${why}` : `${out.ok.length} ${out.ok.length === 1 ? 'appointment' : 'appointments'} restored`)
  }
  const afterDelete = (out, done) => {
    failedOnly(out); refreshAll()
    if (done) { setBulk(null); showToast(`${out.ok.length} ${out.ok.length === 1 ? 'appointment' : 'appointments'} deleted permanently`) } else if (out.ok.length) showToast(`${out.ok.length} deleted permanently`)
  }
  const listView = list.data ? { ...list.data, loading: list.loading, error: '' } : (list.error ? { error: list.error, items: [], total: 0 } : null)

  const goMonth = (d) => { const m = shiftMonth(month, d); setMonth(m); setSelected(`${m}-01`) }
  const goToday = () => { setMonth(monthKey(today)); setSelected(today) }

  const viewById = (id) => {
    const found = items?.find((a) => a.id === id)
    if (found) return setDlg({ type: 'view', appt: found })
    const d = day.data?.appointments.find((a) => a.id === id)
    if (d) setDlg({ type: 'view', appt: { id: d.id, patientName: d.patientName, date: selected, start: d.start, end: d.end, minutes: 60, service: d.service, status: d.status, isArchived: false, can: {}, condition: '', guardianName: '', guardianEmail: '' } })
  }

  // Opening an appointment the guardian moved to this therapist clears its "New" note.
  const view = (appt) => {
    setDlg({ type: 'view', appt })
    if (appt.reassignedFrom) apptApi.seenReassignment(appt.id).then(loadList).catch(() => {})
  }
  // "View appointment" from a notification or the email: /therapist/appointments?appointment=<id>
  const [params, setParams] = useSearchParams()
  const linkedId = params.get('appointment')
  useEffect(() => {
    if (!linkedId || !items) return
    const found = items.find((a) => a.id === linkedId)
    if (found) view(found)
    else showToast('That appointment is further down the list.')
    setParams((p) => { p.delete('appointment'); return p }, { replace: true })
  }, [linkedId, items]) // eslint-disable-line react-hooks/exhaustive-deps

  const onAction = async (key, appt) => {
    if (waiting.has(appt.id)) { showToast('This appointment has a change waiting to sync. Please wait until it is sent.'); return }
    if (key === 'recommend') { setRec(appt); return }
    if (key === 'restore') { setBulk({ type: 'restore', items: [appt] }); return }
    if (key === 'deleteForever') { setBulk({ type: 'delete', items: [appt] }); return }
    if (key === 'resendReschedule') {
      try { await apptApi.resendReschedule(appt.id); showToast('Email sent again.') } catch (e) { showToast(e.message || 'Could not send the email.') }
      return
    }
    setDlg({ type: key, appt })
  }

  const openNew = async () => {
    try { const d = await patientsApi.list({ limit: 1 }); setNewInfo({ fee: d.fee, therapist: d.therapist }); setNewOpen(true) } catch (e) { showToast(e.message || 'Could not open the form. Try again.') }
  }

  return (
    <TherapistPageShell user={user} onLogout={onLogout} title="Appointments" subtitle="Manage patient sessions and schedules" icon="" menuItems={getTherapistMenuItems(betaTier)}>
      <div className="ap-page">
        <StatCards summary={sum.data} error={sum.error} onRetry={loadSum} />

        <div className="ap-top">
          <SessionCalendar month={month} days={cal.data?.days} loading={cal.loading} error={cal.error} selected={selected} today={today} onSelect={setSelected} onMonth={goMonth} onToday={goToday} onRetry={loadCal} />
          <SelectedDayPanel date={selected} data={day.data} loading={day.loading} error={day.error} onView={viewById} onRetry={loadDay} />
        </div>

        <RequestsToReview data={reqs.data} loading={reqs.loading} error={reqs.error} onRetry={loadReqs} onOpen={(id) => setDlg({ type: 'requests', id })} />

        <AppointmentsList
          sel={sel} onToggle={toggleOne} onTogglePage={togglePage} onClearSel={() => setSel(new Map())} onSelectAll={selectEvery} onBulk={(type) => setBulk({ type, items: [...sel.values()] })}
          waiting={waiting} today={today} state={{ tab, status }} list={listView} search={search} from={from} to={to}
          onFrom={(v) => { setFrom(v); setPage(1) }} onTo={(v) => { setTo(v); setPage(1) }}
          onTab={(t) => { setTab(t); setPage(1) }} onStatus={(s) => { setStatus(s); setPage(1) }} onSearch={setSearch}
          onMore={() => setPage((p) => p + 1)} onNew={openNew} onView={view} onAction={onAction} onRetry={loadList}
        />
      </div>

      {dlg?.type === 'view' && <ViewModal appt={dlg.appt} onClose={() => setDlg(null)} onAction={(k, a) => { setDlg(null); onAction(k, a) }} />}
      {dlg?.type === 'reschedule' && <RescheduleRequestModals appt={dlg.appt} onClose={() => setDlg(null)} onSent={() => { setDlg(null); refreshAll() }} />}
      {(dlg?.type === 'cancelReschedule' || dlg?.type === 'cancelExpired') && <RescheduleAskModal appt={dlg.appt} kind={dlg.type} onClose={() => setDlg(null)} onDone={(msg) => { setDlg(null); showToast(msg); refreshAll() }} />}
      {dlg?.type === 'complete' && <CompleteModal appt={dlg.appt} onClose={() => setDlg(null)} onDone={(out) => { const a = dlg.appt; setDlg(null); if (out.queued) { showToast('Saved on this device. It is marked completed when you are back online.'); return } showToast('Session marked as completed.'); refreshAll(); if (out.canRecommend) setDlg({ type: 'prompt', appt: a }) }} />}
      {dlg?.type === 'archive' && <ArchiveModal appt={dlg.appt} onClose={() => setDlg(null)} onDone={(out) => { setDlg(null); if (out?.queued) { showToast('Saved on this device. It is archived when you are back online.'); return } showToast('Appointment archived.'); refreshAll() }} />}
      {dlg?.type === 'prompt' && <RecommendPrompt appt={dlg.appt} onClose={() => setDlg(null)} onYes={() => { setRec(dlg.appt); setDlg(null) }} />}
      {dlg?.type === 'message' && <MessageGuardianModal patient={{ id: dlg.appt.patientId, name: dlg.appt.patientName, guardianName: dlg.appt.guardianName }} therapistEmail={user?.email} onClose={() => setDlg(null)} />}
      {dlg?.type === 'requests' && <RequestsModal initialId={dlg.id} onClose={() => setDlg(null)} onChanged={refreshAll} showToast={showToast} />}
      {rec && (
        <RecommendSessionModal
          patient={{ name: rec.patientName, guardian: rec.guardianName, lastSessionLabel: `${shortDay(rec.date)} · Completed` }}
          appointmentId={rec.id} therapistName={user?.name || user?.fullName} defaultType={rec.service} onClose={() => setRec(null)}
          onSent={() => { setRec(null); showToast('Recommendation sent to the parent') }}
        />
      )}
      {newOpen && (
        <AddPatientModal
          fee={newInfo?.fee} therapist={newInfo?.therapist}
          onClose={() => { setNewOpen(false); refreshAll() }} onCreated={refreshAll}
          onOpenExisting={() => { setNewOpen(false); navigate('/therapist/patients') }}
          onBookFirst={() => { setNewOpen(false); refreshAll() }}
        />
      )}
      {bulk?.type === 'restore' && <BulkRestoreModal items={bulk.items} onClose={() => setBulk(null)} onDone={afterRestore} />}
      {bulk?.type === 'delete' && <BulkDeleteApptModal items={bulk.items} onClose={() => setBulk(null)} onDone={afterDelete} />}
      <Toast text={toast} />
    </TherapistPageShell>
  )
}
