import type { User } from './types'

function canUseDeveloperCapability(user: User | null, capability: 'developer.settings.manage' | 'audit.logs.read') {
  return Boolean(user && user.role !== 'observer' && (user.systemAccessLevel === 'DEVELOPER'
    || ((user.globalCapabilities ?? user.capabilities)?.includes(capability) && !user.capabilityOverrides?.some(
      rule => rule.capabilityCode === capability && rule.effect === 'DENY'))))
}

export function canManageDeveloperSettings(user: User | null) {
  return canUseDeveloperCapability(user, 'developer.settings.manage')
}

export function canReadOperationLogs(user: User | null) {
  return canUseDeveloperCapability(user, 'audit.logs.read')
}

export function canOpenDeveloperCenter(user: User | null) {
  return canManageDeveloperSettings(user) || canReadOperationLogs(user)
}

export function canReadAppointments(user: User | null) {
  return Boolean(user && user.role !== 'observer' && (user.systemAccessLevel === 'DEVELOPER'
    || user.capabilities?.includes('organization.structure.read') || user.capabilities?.includes('organization.structure.manage')))
}

export const teamManagementTabs = [
  { id: 'squadrons', label: '中队管理', capabilities: ['organization.squadron.manage'] },
  { id: 'squads', label: '分队管理', capabilities: ['organization.squad.read.managed', 'organization.squad.join'] },
  { id: 'training-groups', label: '备赛小组', capabilities: ['attendance.read.managed'] },
] as const

export function accessibleTeamManagementTabs(user: User | null) {
  if (!user) return []
  return teamManagementTabs.filter(tab => (user.role !== 'observer' || tab.id === 'squads')
    && tab.capabilities.some(capability => user.capabilities?.includes(capability)))
    .map(({ id, label }) => ({ id, label: id === 'squads' && !user.capabilities?.includes('organization.squad.read.managed') ? '我的分队' : label }))
}

export function teamManagementLabel(user: User | null) {
  const tabs = accessibleTeamManagementTabs(user)
  if (!tabs.length) return ''
  return tabs.length === 1 ? tabs[0].label : '队伍管理'
}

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
