import { describe, it, expect } from 'vitest'
import { buildStaffLogin } from './employeeEmails.js'

const base = { name: 'Sample Hire', email: 'hire@example.com', tempPassword: 'fake-temp-pass', link: 'https://app.test/staff-invite?token=abc' }

describe('staff login e-mail', () => {
  it('owner uploaded: login only, no document request', () => {
    const m = buildStaffLogin({ ...base, documentsBy: 'owner' })
    for (const body of [m.html, m.plain]) {
      expect(body).toContain('Your documents are already on file, so there is nothing to upload.')
      expect(body).not.toContain('upload your documents')
      expect(body).not.toContain('PRC License')
      expect(body).toContain('fake-temp-pass')
    }
    expect(m.html).toContain("You're hired!")
    expect(m.html).toContain('Set your password')
  })
  it('employee uploads: lists the documents still needed', () => {
    const m = buildStaffLogin({ ...base, documentsBy: 'employee', missing: ['Professional License (PTR)', 'PRC License', 'Diploma / Certificate', 'Valid ID'] })
    for (const body of [m.html, m.plain]) {
      expect(body).toContain('One more thing: upload your documents')
      expect(body).toContain('these 4 documents')
      expect(body).toContain('Valid ID')
      expect(body).not.toContain('already on file')
    }
  })
  it('leaves the password box out once they chose their own', () => {
    const m = buildStaffLogin({ ...base, tempPassword: null, documentsBy: 'employee', missing: ['Valid ID'] })
    expect(m.html).not.toContain('Temporary password')
    expect(m.plain).not.toContain('Temporary password')
    expect(m.plain).toContain('this document')
  })
})
