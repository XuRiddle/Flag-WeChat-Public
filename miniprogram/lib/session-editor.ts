import type { Candidate } from './publication'
import { timeRangeIsValid } from './publication'
import type { Training } from './types'

export interface EditSession extends Training {
  revision: number
  leaveCount?: number
  canManageEntireAudience?: boolean
  memberScopeLimited?: boolean
  targetSquadronId?: string | null
  targetGroupId?: string | null
  participantIds?: string[]
}

export interface ScopeOption {
  label: string
  squadronId: string | null
  groupId: string | null
}

export interface EditPreview {
  impactRevision: string
  sessionRevision?: number
  members: { id: string; displayName: string }[]
  affectedLeaves: { id: string; name: string; status: 'PENDING' | 'APPROVED' }[]
  transferOptions: { id: string; name: string; sessionDate: string; trainingPeriod: string; targetSquadronName?: string | null; targetGroupName?: string | null }[]
}

function localTime(value?: string | null) {
  if (!value) return ''
  if (/^\d{2}:\d{2}$/.test(value)) return value
  const timestamp = Date.parse(value)
  return Number.isFinite(timestamp) ? new Date(timestamp + 8 * 3600000).toISOString().slice(11, 16) : ''
}

export function sessionBasics(session: EditSession) {
  return {
    name: session.name, location: session.location ?? '',
    scheduledTime: localTime(session.scheduledTime || session.scheduledAt), endTime: localTime(session.endsAt),
  }
}

export function sessionBasicsPayload(session: EditSession, draft: ReturnType<typeof sessionBasics>) {
  const baseline = sessionBasics(session)
  const payload: Record<string, string> = {}
  if (draft.name.trim() !== baseline.name.trim()) {
    const name = draft.name.trim()
    if (name.length < 2) throw new Error('场次名称至少需要 2 个字符')
    payload.name = name
  }
  if (draft.location.trim() !== baseline.location.trim()) payload.location = draft.location.trim()
  if (draft.scheduledTime !== baseline.scheduledTime || draft.endTime !== baseline.endTime) {
    if (!timeRangeIsValid(draft.scheduledTime, draft.endTime, session.sessionType === 'TASK')) {
      throw new Error('请填写同一天内的有效时段，结束时间须晚于集合时间')
    }
    payload.scheduledTime = draft.scheduledTime
    payload.endTime = draft.endTime
  }
  return payload
}

export function editScopes(session: EditSession, squadrons: { id: string; name: string }[], groups: { id: string; name: string }[]) {
  const squadronRows = new Map(squadrons.map(item => [item.id, item.name]))
  const groupRows = new Map(groups.map(item => [item.id, item.name]))
  if (session.targetSquadronId && !squadronRows.has(session.targetSquadronId)) squadronRows.set(session.targetSquadronId, session.targetSquadronName || '当前中队')
  if (session.targetGroupId && !groupRows.has(session.targetGroupId)) groupRows.set(session.targetGroupId, session.targetGroupName || '当前备赛小组')
  return [
    { label: '全队', squadronId: null, groupId: null },
    ...Array.from(squadronRows, ([squadronId, name]) => ({ label: '中队 · ' + name, squadronId, groupId: null })),
    ...(session.trainingPeriod === 'SPECIAL'
      ? Array.from(groupRows, ([groupId, name]) => ({ label: '备赛小组 · ' + name, squadronId: null, groupId })) : []),
  ] satisfies ScopeOption[]
}

export function matchesSessionCategory(session: EditSession, candidate: Pick<Candidate, 'memberType'>) {
  if (session.targetMemberCategory === 'RESERVE') return ['reserve_first', 'reserve_second'].includes(candidate.memberType)
  return session.targetMemberCategory !== 'FORMAL' || candidate.memberType === 'formal'
}

export function audienceEditPayload(scope: ScopeOption, memberIds: string[] | null) {
  if (scope.groupId && memberIds?.length === 0) throw new Error('本场备赛小组至少需要一名队员')
  return { targetSquadronId: scope.squadronId, targetGroupId: scope.groupId, ...(scope.groupId && memberIds ? { participantIds: memberIds } : {}) }
}

export function canEditSession(session: EditSession) {
  return session.canManageEntireAudience !== false
    && !(session.memberScopeLimited && session.canManageEntireAudience !== true)
    && Number.isInteger(session.revision) && ['PLANNED', 'OPEN'].includes(session.status ?? '')
    && ['ACTIVE', 'REVIEW'].includes(session.semesterStatus ?? '') && !session.finalizedAt
}
