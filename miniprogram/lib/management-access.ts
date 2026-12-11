import type { User } from './types'

export function scoringScope(user: User | null) {
  if (!user || user.role === 'observer') return null
  if (user.role === 'admin') return 'team'
  if (user.capabilities.includes('score.workspace.read')) return 'managed'
  return user.capabilities.includes('score.workspace.read.squad') ? 'squad' : null
}

export function canReadReports(user: User | null) {
  return Boolean(user && user.role !== 'observer' && (scoringScope(user) || user.systemAccessLevel === 'DEVELOPER'))
}

export function canManageMembers(user: User | null) {
  return Boolean(user && user.role !== 'observer' && user.capabilities.includes('member.manage'))
}

export function canReadMembers(user: User | null) {
  return Boolean(user && user.role !== 'observer' && (canManageMembers(user) || user.capabilities.includes('member.read.managed')))
}

export function canManageOrganization(user: User | null, status: string | undefined) {
  return Boolean(user && user.role !== 'observer' && user.capabilities.includes('organization.structure.manage')
    && (status === 'ACTIVE' || status === 'REVIEW'))
}
