import { ObjectId } from 'mongodb'
import { describe, it, expect } from 'vitest'
import { mayVerify, modeOf } from './branchSecretary.js'

const id = () => new ObjectId()
const secretary = { _id: id(), role: 'Therapist' }
const owner = { _id: id(), role: 'Owner' }
const therapist = { _id: id(), role: 'Therapist' }
const manager = { _id: id(), role: 'Manager' }
const branch = (extra = {}) => ({ _id: id(), manager_user_id: manager._id, ...extra })

describe('who may check a payment', () => {
  it('no secretary: the Owner and the branch Manager check it, a therapist cannot', () => {
    const b = branch()
    expect(mayVerify(b, owner)).toMatchObject({ ok: true, as: 'owner' })
    expect(mayVerify(b, manager)).toMatchObject({ ok: true })
    expect(mayVerify(b, therapist).ok).toBe(false)
  })
  it('secretary only (the default): the secretary yes, the Owner and Manager no', () => {
    const b = branch({ secretary: { user_id: secretary._id } })
    expect(modeOf(b)).toBe('secretary_only')
    expect(mayVerify(b, secretary)).toMatchObject({ ok: true, as: 'secretary' })
    expect(mayVerify(b, owner)).toMatchObject({ ok: false, code: 'SECRETARY_ONLY' })
    expect(mayVerify(b, manager).ok).toBe(false)
  })
  it('secretary and Owner: either can', () => {
    const b = branch({ secretary: { user_id: secretary._id }, payment_verification: 'secretary_and_owner' })
    expect(mayVerify(b, secretary).ok).toBe(true)
    expect(mayVerify(b, owner).ok).toBe(true)
  })
  it('a secretary of another branch has no power here', () => {
    const b = branch({ secretary: { user_id: id() } })
    expect(mayVerify(b, secretary).ok).toBe(false)
  })
  it('a Manager never acts for another branch', () => {
    const b = { _id: id(), manager_user_id: id() }
    expect(mayVerify(b, manager)).toMatchObject({ ok: false, code: 'FORBIDDEN_BRANCH' })
  })
  it('no branch: refused', () => { expect(mayVerify(null, owner).ok).toBe(false) })
})
