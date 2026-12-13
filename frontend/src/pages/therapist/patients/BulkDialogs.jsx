import { useState } from 'react'
import { Archive, Trash2, AlertTriangle } from 'lucide-react'
import { Dialog, Avatar } from './ui'
import { patientsApi } from './api'

const names = (list) => (list.length <= 2 ? list.map((p) => p.name).join(' and ') : `${list.slice(0, 2).map((p) => p.name).join(', ')} and ${list.length - 2} more`)
const plural = (n) => (n === 1 ? 'patient' : 'patients')

// Unarchive one or more patients. The server re-checks that each one is this therapist's.
export function BulkUnarchiveModal({ patients, onClose, onDone }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const go = async () => {
    if (busy) return
    setBusy(true); setError('')
    try { onDone(await patientsApi.bulkUnarchive(patients.map((p) => p.id))) } catch (e) { setError(e.message || 'Could not unarchive.'); setBusy(false) }
  }
  return (
    <Dialog
      narrow icon={Archive} title={`Unarchive ${patients.length} ${plural(patients.length)}?`} onClose={busy ? () => {} : onClose} locked={busy} labelId="pm-bulk-unarchive-title"
      footer={(
        <>
          <button type="button" className="pm-btn light" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="pm-btn primary" onClick={go} disabled={busy} data-autofocus><Archive size={16} aria-hidden="true" /> {busy ? 'Unarchiving…' : 'Unarchive'}</button>
        </>
      )}
    >
      <p className="pm-muted">{names(patients)} return{patients.length === 1 ? 's' : ''} to your Active list. Their sessions and notes stay as they are, and they can book with you again.</p>
      {error && <p className="pm-form-error" role="alert"><AlertTriangle size={15} aria-hidden="true" /> {error}</p>}
    </Dialog>
  )
}

// Permanent delete of archived patients. DELETE must be typed (case sensitive); the server checks it again, plus every blocker.
export function BulkDeleteModal({ patients, onClose, onDone }) {
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [blocked, setBlocked] = useState([])
  const list = blocked.length ? patients.filter((p) => blocked.some((b) => b.id === p.id)) : patients
  const go = async () => {
    if (busy || typed !== 'DELETE') return
    setBusy(true); setError('')
    try {
      const out = await patientsApi.bulkRemove(list.map((p) => p.id), typed)
      if (out.failed.length) {
        const byId = new Map(patients.map((p) => [p.id, p]))
        setBlocked(out.failed.map((f) => ({ id: f.id, text: `${byId.get(f.id)?.name || 'A patient'}: ${f.message}` })))
        setTyped(''); setBusy(false)
        onDone(out, false)
      } else onDone(out, true)
    } catch (e) { setError(e.message || 'Could not delete.'); setBusy(false) }
  }
  return (
    <Dialog
      icon={Trash2} tone="danger" title={`Delete ${list.length} ${plural(list.length)} permanently?`} subtitle="This cannot be undone." onClose={busy ? () => {} : onClose} locked={busy} labelId="pm-bulk-delete-title"
      footer={(
        <>
          <button type="button" className="pm-btn light" onClick={onClose} disabled={busy} data-autofocus>Cancel</button>
          <button type="button" className="pm-btn danger" onClick={go} disabled={busy || typed !== 'DELETE'}><Trash2 size={16} aria-hidden="true" /> {busy ? 'Deleting…' : 'Delete permanently'}</button>
        </>
      )}
    >
      <ul className="pm-bulk-list">
        {list.map((p) => (
          <li key={p.id}><Avatar id={p.id} name={p.name} photoUrl={p.photoUrl} size={32} /><span>{p.name}</span>{p.age != null && <em>Age {p.age}</em>}</li>
        ))}
      </ul>
      {blocked.length > 0 && (
        <div className="pm-form-error" role="alert"><AlertTriangle size={15} aria-hidden="true" /><span>Could not delete:<br />{blocked.map((b) => <span key={b.id} className="pm-block">{b.text}</span>)}</span></div>
      )}
      <div className="pm-danger-box"><p><b>Everything is removed:</b> profile, sessions, SOAP notes, progress and messages. Other therapists and guardians lose access too. If you only want them out of your list, use Unarchive instead.</p></div>
      <label className="pm-label" htmlFor="pm-bulk-delete-input">Type <code className="pm-del-word">DELETE</code> to confirm</label>
      <input id="pm-bulk-delete-input" className="pm-input" value={typed} onChange={(e) => { setTyped(e.target.value); setError('') }} autoComplete="off" spellCheck="false" />
      {error && <p className="pm-form-error" role="alert"><AlertTriangle size={15} aria-hidden="true" /> {error}</p>}
    </Dialog>
  )
}
