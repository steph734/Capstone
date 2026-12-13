import { useState } from 'react'
import { ArchiveRestore, AlertTriangle } from 'lucide-react'
import { Dialog } from '../patients/ui'
import TypeDeleteDialog from '../patients/TypeDeleteDialog'
import { StatusPill } from './ui'
import { apptApi } from './api'
import { fmt12, weekday3, dayNum, month3, shortDay } from './format'

const plural = (n) => (n === 1 ? 'appointment' : 'appointments')
const Line = ({ a }) => (
  <>
    <span className="ap-mini-date" aria-hidden="true"><small>{weekday3(a.date)}</small><b>{dayNum(a.date)}</b><small>{month3(a.date)}</small></span>
    <span className="ap-mini-what">{fmt12(a.start)} · {a.service}</span>
    <StatusPill status={a.status} />
  </>
)

// Restore archived appointments. The server puts past ones straight back and re-checks upcoming ones (free time, clinic open).
export function BulkRestoreModal({ items, onClose, onDone }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const go = async () => {
    if (busy) return
    setBusy(true); setError('')
    try { onDone(await apptApi.bulkRestore(items.map((a) => a.id))) } catch (e) { setError(e.message || 'Could not restore.'); setBusy(false) }
  }
  return (
    <Dialog
      narrow icon={ArchiveRestore} title={`Restore ${items.length} ${plural(items.length)}?`} subtitle="They return to your Active list with their original status, notes and payments." onClose={busy ? () => {} : onClose} locked={busy} labelId="ap-bulk-restore-title"
      footer={(
        <>
          <button type="button" className="pm-btn light" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="pm-btn primary" onClick={go} disabled={busy} data-autofocus><ArchiveRestore size={16} aria-hidden="true" /> {busy ? 'Restoring…' : 'Restore'}</button>
        </>
      )}
    >
      <ul className="pm-bulk-list">{items.map((a) => <li key={a.id}><Line a={a} /></li>)}</ul>
      <p className="ap-restore-note">An upcoming session is restored only if its time is still free and the clinic is open that day. Otherwise it stays archived and we tell you why.</p>
      {error && <p className="pm-form-error" role="alert"><AlertTriangle size={15} aria-hidden="true" /> {error}</p>}
    </Dialog>
  )
}

// Permanent delete through the shared type-DELETE dialog.
export function BulkDeleteApptModal({ items, onClose, onDone }) {
  const byId = new Map(items.map((a) => [a.id, a]))
  const confirm = async (word) => {
    const out = await apptApi.bulkRemove(items.map((a) => a.id), word)
    onDone(out, !out.failed.length)
    return out.failed.length ? out.failed.map((f) => ({ key: f.id, text: `${shortDay(byId.get(f.id)?.date || '')}, ${fmt12(byId.get(f.id)?.start)}: ${f.message}` })) : null
  }
  return (
    <TypeDeleteDialog
      labelId="ap-bulk-delete-title" onClose={onClose} onConfirm={confirm}
      title={(n) => `Delete ${n} ${plural(n)} permanently?`}
      items={items.map((a) => ({ key: a.id, node: <Line a={a} /> }))}
      notice={<><b>Removed for good:</b> the appointment, its SOAP note, attendance and reminders. Payments stay on record. If you just want them off your calendar, keep them archived.</>}
    />
  )
}
