import type { Candidate } from './publication'
import type { SessionType } from './types'

export interface RosterMember extends Candidate {
  selectionDisabled?: boolean
  selectionNote?: string
}

export interface SessionRoster {
  name: string
  sessionDate?: string
  revision: number
  rosterRevision?: string
  participantIds: string[]
  members: RosterMember[]
}

interface Change { id: string; displayName: string; transfer?: string }
export interface RosterPreview {
  impactRevision: string
  total: number
  added: Change[]
  removed: Change[]
  transferLeaveCount: number
}

export function rosterPath(id: string, kind: SessionType) {
  return '/attendance/sessions/' + id + (kind === 'TRAINING' ? '/training-roster' : '/task-roster')
}

export function rosterChanges(original: string[], selected: string[]) {
  const before = new Set(original)
  const after = new Set(selected)
  const added = selected.filter(id => !before.has(id))
  const removed = original.filter(id => !after.has(id))
  const changed = Boolean(added.length || removed.length)
  return { added, removed, changed, canPreview: changed && selected.length >= 1 && selected.length <= 500 }
}

// A published roster may include people who are no longer eligible for new assignments.
export function validateSelection(roster: SessionRoster, selected: string[]) {
  const members = new Map(roster.members.map(person => [person.id, person]))
  const before = new Set(roster.participantIds)
  const after = new Set(selected)
  if (!Number.isInteger(roster.revision) || roster.revision < 0 || members.size !== roster.members.length
    || (roster.rosterRevision !== undefined && !/^[0-9a-f]{64}$/.test(roster.rosterRevision))
    || before.size !== roster.participantIds.length || after.size !== selected.length
    || [...before, ...after].some(id => !members.has(id))) {
    throw new Error('场次名单不完整，请重新读取名单')
  }
  if (roster.members.some(person => person.selectionDisabled && before.has(person.id) !== after.has(person.id))) {
    throw new Error('已锁定的队员不能变更，请重新核对')
  }
}

export function reviewRoster(roster: SessionRoster, selected: string[], result: RosterPreview) {
  const { added, removed } = rosterChanges(roster.participantIds, selected)
  const matches = (rows: Change[], ids: string[]) => {
    const actual = new Set(rows.map(row => row.id))
    return rows.length === ids.length && actual.size === ids.length && ids.every(id => actual.has(id))
  }
  if (!result || !/^[0-9a-f]{64}$/.test(result.impactRevision) || result.total !== selected.length
    || !Array.isArray(result.added) || !Array.isArray(result.removed)
    || !matches(result.added, added) || !matches(result.removed, removed)
    || !Number.isInteger(result.transferLeaveCount) || result.transferLeaveCount < 0) {
    throw new Error('预览与所选名单不一致，请重新读取名单并核对')
  }
  const accounts = new Map(roster.members.map(person => [person.id, person.username]))
  const withAccount = (person: Change) => ({ ...person, account: accounts.get(person.id) || '' })
  return { ...result, added: result.added.map(withAccount), removed: result.removed.map(withAccount) }
}
