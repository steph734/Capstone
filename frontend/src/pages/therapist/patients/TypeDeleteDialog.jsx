import { useState } from 'react'
import { Trash2, AlertTriangle } from 'lucide-react'
import { Dialog } from './ui'

// The ONE "type DELETE" dialog, shared by the archived Patients and archived Appointments pages.
//   items:     [{ key, node }]  what will be removed (the caller draws each line)
//   notice:    the red explanation (node)
//   onConfirm: async (word) => null when it all worked, or [{ key, text }] for the items that could not be deleted
// The button stays disabled until the word is exactly DELETE (case sensitive). Cancel has the focus. The server checks the word again.
export default function TypeDeleteDialog({ title, items, notice, onClose, onConfirm, labelId = 'pm-type-delete-title' }) {
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [blocked, setBlocked] = useState([])
  const shown = blocked.length ? items.filter((i) => blocked.some((b) => b.key === i.key)) : items
  const go = async () => {
    if (busy || typed !== 'DELETE') return
    setBusy(true); setError('')
    try {
      const failed = await onConfirm(typed)
      if (failed?.length) { setBlocked(failed); setTyped(''); setBusy(false) }
    } catch (e) { setError(e.message || 'Could not delete.'); setBusy(false) }
  }
  return (
    <Dialog
      icon={Trash2} tone="danger" title={title(shown.length)} subtitle="This cannot be undone." onClose={busy ? () => {} : onClose} locked={busy} labelId={labelId}
      footer={(
        <>
          <button type="button" className="pm-btn light" onClick={onClose} disabled={busy} data-autofocus>Cancel</button>
          <button type="button" className="pm-btn danger" onClick={go} disabled={busy || typed !== 'DELETE'}><Trash2 size={16} aria-hidden="true" /> {busy ? 'Deleting…' : 'Delete permanently'}</button>
        </>
      )}
    >
      <ul className="pm-bulk-list">{shown.map((i) => <li key={i.key}>{i.node}</li>)}</ul>
      {blocked.length > 0 && (
        <div className="pm-form-error" role="alert"><AlertTriangle size={15} aria-hidden="true" /><span>Could not delete:<br />{blocked.map((b) => <span key={b.key} className="pm-block">{b.text}</span>)}</span></div>
      )}
      <div className="pm-danger-box"><p>{notice}</p></div>
      <label className="pm-label" htmlFor={`${labelId}-input`}>Type <code className="pm-del-word">DELETE</code> to confirm</label>
      <input id={`${labelId}-input`} className="pm-input" value={typed} onChange={(e) => { setTyped(e.target.value); setError('') }} autoComplete="off" spellCheck="false" />
      {error && <p className="pm-form-error" role="alert"><AlertTriangle size={15} aria-hidden="true" /> {error}</p>}
    </Dialog>
  )
}
