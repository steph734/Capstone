import { useCallback, useEffect, useState } from 'react'
import SessionCalendar from '../../therapist/appointments/SessionCalendar'
import '../../therapist/appointments/appointments.css'
import { monthKey, shiftMonth } from '../../therapist/appointments/format'
import DayPanel from './DayPanel'
import ExceptionModal, { ReopenModal } from './ExceptionModal'
import { dayTitle, getDay, getMonth, plural, shortDay } from './calendarApi'
import './calendar.css'

// The Session calendar row of the Owner Appointments page: the same calendar as the therapist page + the Selected day panel.
// `onChanged({ message, date, requests })` lets the page show the green banner and refresh its table.
export default function OwnerSessionCalendar({ onChanged, onOpenAppointment }) {
  const [month, setMonth] = useState(null)
  const [selected, setSelected] = useState(null)
  const [cal, setCal] = useState({ data: null, loading: true, error: '' })
  const [day, setDay] = useState({ data: null, loading: true, error: '' })
  const [modal, setModal] = useState(null) // 'half' | 'closed' | 'reopen'

  const loadMonth = useCallback((m) => {
    if (!m) return Promise.resolve()
    setCal((c) => ({ ...c, loading: true, error: '' }))
    return getMonth(m).then((d) => {
      setCal({ data: d, loading: false, error: '' })
      setSelected((s) => s || d.today)
    }).catch((e) => setCal((c) => ({ ...c, loading: false, error: 'We could not load the calendar.' + (e?.message ? '' : '') })))
  }, [])
  const loadDay = useCallback((d) => {
    if (!d) return Promise.resolve()
    setDay((x) => ({ ...x, loading: true, error: '' }))
    return getDay(d).then((data) => setDay({ data, loading: false, error: '' })).catch(() => setDay({ data: null, loading: false, error: 'We could not load this day.' }))
  }, [])

  // The first month is the current one: ask the server for "today" (clinic time) once.
  useEffect(() => { getMonth(new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' }).slice(0, 7)).then((d) => { setMonth(d.month); setSelected(d.today); setCal({ data: d, loading: false, error: '' }) }).catch(() => setCal({ data: null, loading: false, error: 'We could not load the calendar.' })) }, [])
  useEffect(() => { if (month && cal.data?.month !== month) loadMonth(month) }, [month]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (selected) loadDay(selected) }, [selected, loadDay])

  const today = cal.data?.today || new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' })
  const goMonth = (delta) => setMonth((m) => shiftMonth(m || monthKey(today), delta))
  const goToday = () => { setMonth(monthKey(today)); setSelected(today) }
  const refresh = () => Promise.all([loadMonth(month), loadDay(selected)])

  const saved = (out) => {
    setModal(null)
    refresh()
    const who = out.affected ? ` ${plural(out.affected, 'patient was', 'patients were')} ${out.emailed === out.affected ? 'emailed' : 'asked'} to choose a new time.` : ''
    const what = out.type === 'closed' ? 'Day closed' : 'Half day saved'
    onChanged?.({ message: `${what} for ${shortDay(out.date)}.${who}`, date: out.date, requests: out.affected > 0 })
  }
  const reopened = (out) => {
    setModal(null)
    refresh()
    onChanged?.({ message: `${shortDay(out.date)} is open all day again.${out.restored ? ` ${plural(out.restored, 'appointment is', 'appointments are')} back to the original time.` : ''}`, date: out.date, requests: false })
  }

  if (!month || !cal.data && cal.loading) return <div className="oc-row"><div className="ap-page"><section className="ap-card ap-cal" aria-busy="true"><div className="oc-skel tall"><i /><i /><i /></div></section></div><DayPanel loading /></div>
  const branches = cal.data?.branches || []
  const inScope = day.data?.perBranch?.length ? day.data.perBranch.map((b) => ({ id: b.branchId, name: b.name })) : branches
  const initial = day.data?.exception || null

  return (
    <div className="oc-row">
      <div className="ap-page oc-cal">
        <SessionCalendar month={month} days={cal.data?.days} loading={cal.loading} error={cal.error} selected={selected} today={today} onSelect={setSelected} onMonth={goMonth} onToday={goToday} onRetry={() => loadMonth(month)} showCount={false} />
      </div>
      <DayPanel date={selected} day={day.data} loading={day.loading} error={day.error} onRetry={() => loadDay(selected)} onOpenAppointment={onOpenAppointment}
        onHalf={() => setModal('half')} onClose={() => setModal('closed')} onReopen={() => setModal('reopen')} />
      {modal === 'half' && <ExceptionModal type="half_day" date={selected} branches={inScope} initial={initial?.type === 'half_day' ? initial : null} onClose={() => setModal(null)} onSaved={saved} />}
      {modal === 'closed' && <ExceptionModal type="closed" date={selected} branches={inScope} initial={initial} onClose={() => setModal(null)} onSaved={saved} />}
      {modal === 'reopen' && <ReopenModal date={selected} branchIds={inScope.map((b) => b.id)} onClose={() => setModal(null)} onDone={reopened} />}
      <span className="oc-sr" aria-live="polite">{selected ? dayTitle(selected) : ''}</span>
    </div>
  )
}
