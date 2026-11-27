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
  return user?.role === 'admin'
}

export function canManageOrganization(user: User | null, status: string | undefined) {
  return Boolean(user?.role === 'admin' && user.capabilities.includes('organization.structure.manage')
    && (status === 'ACTIVE' || status === 'REVIEW'))
}
