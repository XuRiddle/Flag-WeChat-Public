import { collegeNames } from './colleges'
import { chinaDate, memberLabel } from './format'
import { choice } from './profile-fields'

export interface MemberRecord {
  id: string; username: string; displayName: string; studentNo: string | null; gradeLabel: string | null
  role: string; memberType: string; orgUnit: string | null; dutyGroup: string | null; positionCodes: string[]
  isActive: boolean; joinedOn: string | null; leftOn: string | null; accountPermanent: boolean
  departureId: string | null; departedAt: string | null; lockedUntil: string | null; mustChangePassword: boolean
  [key: string]: unknown
}

export interface OrganizationMember {
  id: string; updatedAt: string; memberType: string; dutyGroup: string | null; squadronId: string | null
  primaryDepartmentId?: string | null
  positionCodes: string[]
}

export interface Organization {
  semester: { id: string; name: string; status: string } | null
  dutyGroups: Array<{ code: string; name: string }>
  squadrons: Array<{ id: string; name: string; status: string }>
  positionOptions: Array<{ code: string; name: string }>
  members: OrganizationMember[]
}

export const colleges = [
  choice('', '未填写'), ...collegeNames.map(value => choice(value)),
]
export const grades = [
  choice('', '未填写'), ...['大一', '大二', '大三', '大四'].map(value => choice(value)),
]
export const memberTypes = [
  choice('reserve_first', '预备役（一年级）'), choice('reserve_second', '预备役（二年级）'),
  choice('formal', '正式役'), choice('retained', '留队'),
]
export const dutyGroups = [
  choice('', '未分组'), choice('TRAINING', '训练组'), choice('LOGISTICS', '后勤组'),
  choice('PUBLICITY', '活动宣教组'), choice('PRESIDIUM', '主席团'),
]
export const accountRoles = [
  choice('member', '普通账号'), choice('admin', '主席团级管理员'), choice('observer', '参观者（只读）'),
]
export const presidiumPositions = ['CAPTAIN', 'COACH', 'POLITICAL_COMMISSAR', 'SECRETARY_GENERAL']

export function positionsForGroup(group: string, memberType: string, role: string) {
  if (role === 'observer' || memberType === 'retired') return []
  if (group === 'PRESIDIUM') return role === 'admin' ? presidiumPositions : []
  if (memberType !== 'formal') return []
  const byGroup: Record<string, string[]> = {
    TRAINING: ['SQUAD_CAPTAIN', 'SABER_BEARER'],
    LOGISTICS: ['LOGISTICS_LEAD', 'LOGISTICS_MEMBER'],
    PUBLICITY: ['PUBLICITY_LEAD', 'PUBLICITY_MEMBER'],
  }
  return byGroup[group] ?? []
}

export function memberAccountState(member: MemberRecord) {
  if (member.departureId) return { state: 'departed', label: '已退队', tone: '' }
  if (!member.isActive) return { state: 'inactive', label: '已停用', tone: '' }
  if (!member.accountPermanent && member.leftOn && member.leftOn < chinaDate()) return { state: 'inactive', label: '已到期', tone: '' }
  if (member.lockedUntil && Date.parse(member.lockedUntil) > Date.now()) return { state: 'active', label: '已锁定', tone: 'bad' }
  if (member.mustChangePassword) return { state: 'active', label: '待改密', tone: 'warn' }
  return { state: 'active', label: '已启用', tone: 'ok' }
}

export function memberIdentity(member: MemberRecord) {
  if (member.role === 'observer') return '参观者'
  return member.departureId ? '已退队' : memberLabel(member.memberType)
}
