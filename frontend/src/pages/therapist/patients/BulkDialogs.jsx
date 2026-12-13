import { useState } from 'react'
import { Archive, AlertTriangle } from 'lucide-react'
import { Dialog, Avatar } from './ui'
import TypeDeleteDialog from './TypeDeleteDialog'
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

// Permanent delete of archived patients, through the shared type-DELETE dialog. The server checks the word and every blocker again.
export function BulkDeleteModal({ patients, onClose, onDone }) {
  const byId = new Map(patients.map((p) => [p.id, p]))
  const confirm = async (word) => {
    const out = await patientsApi.bulkRemove(patients.map((p) => p.id), word)
    onDone(out, !out.failed.length)
    return out.failed.length ? out.failed.map((f) => ({ key: f.id, text: `${byId.get(f.id)?.name || 'A patient'}: ${f.message}` })) : null
  }
  return (
    <TypeDeleteDialog
      labelId="pm-bulk-delete-title" onClose={onClose} onConfirm={confirm}
      title={(n) => `Delete ${n} ${plural(n)} permanently?`}
      items={patients.map((p) => ({ key: p.id, node: <><Avatar id={p.id} name={p.name} photoUrl={p.photoUrl} size={32} /><span>{p.name}</span>{p.age != null && <em>Age {p.age}</em>}</> }))}
      notice={<><b>Everything is removed:</b> profile, sessions, SOAP notes, progress and messages. Other therapists and guardians lose access too. If you only want them out of your list, use Unarchive instead.</>}
    />
  )
}
