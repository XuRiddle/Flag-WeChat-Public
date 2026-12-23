import { api, ApiError } from './api'
import { choice } from './profile-fields'

export interface Department {
  id: string
  parentId: string | null
  code: string
  name: string
  legacyDutyGroup: string | null
  isActive?: boolean
  description?: string
  sortOrder?: number
  activeMemberCount?: number
  activePositionCount?: number
}

export const scopeLabels = {
  GLOBAL: '全队', DEPARTMENT: '本部门', SUBTREE: '本部门及下级', SELF: '本人', ASSIGNED_SQUADS: '实际负责的分队',
}
export type ScopeType = keyof typeof scopeLabels
export type PositionGrant = { capabilityCode: string; scopeType: ScopeType }
export interface Position {
  code: string
  departmentId: string
  name: string
  description?: string
  sortOrder?: number
  isActive?: boolean
  grants?: PositionGrant[]
  activeMemberCount?: number
  openAppointmentCount?: number
}
export interface CapabilityOption {
  code: string
  name: string
  group: string
  scopeTypes: ScopeType[]
}
export interface OrganizationCatalog {
  revision: number
  departments: Department[]
  positions: Position[]
  capabilityOptions?: CapabilityOption[]
  maxDepartmentDepth?: number
  createdDepartmentId?: string
  createdPositionCode?: string
}
export interface AppointmentMember {
  id: string
  displayName: string
  username: string
  role: string
  memberType: string
  updatedAt: string
  primaryDepartmentId: string | null
  departmentIds: string[]
  positionCodes: string[]
  appointments: { positionCode: string; positionName: string; departmentName: string | null; permanent: boolean }[]
}
export interface Appointments {
  semester: { id: string; name: string; status: string } | null
  canManage: boolean
  members: AppointmentMember[]
}

export async function readCatalog(publicRead = false): Promise<OrganizationCatalog | null> {
  try {
    return await api<OrganizationCatalog>(publicRead ? '/public/organization-catalog' : '/organization/catalog', { public: publicRead })
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null
    throw error
  }
}

export function departmentTree(departments: Department[]) {
  const ordered = departments.map((node, index) => ({ node, index }))
    .sort((a, b) => (a.node.sortOrder ?? a.index) - (b.node.sortOrder ?? b.index) || a.node.name.localeCompare(b.node.name))
  const byRoot = new Map<string | null, Department[]>()
  const ids = new Set(departments.map(node => node.id))
  for (const { node } of ordered) {
    const key = node.parentId && ids.has(node.parentId) ? node.parentId : null
    const branch = byRoot.get(key) ?? []
    branch.push(node)
    byRoot.set(key, branch)
  }
  const visited = new Set<string>()
  const rows: Array<Department & { depth: number; path: string; enabled: boolean }> = []
  function visit(node: Department, parents: string[], enabled: boolean) {
    if (visited.has(node.id)) return
    visited.add(node.id)
    const path = [...parents, node.name]
    const active = enabled && node.isActive !== false
    rows.push({ ...node, depth: parents.length, path: path.join(' / '), enabled: active })
    for (const child of byRoot.get(node.id) ?? []) visit(child, path, active)
  }
  for (const node of byRoot.get(null) ?? []) visit(node, [], true)
  return rows
}

export function departmentChoices(departments: Department[], emptyLabel: string, selected = '') {
  const rows = departmentTree(departments)
  return [
    choice('', emptyLabel),
    ...rows.filter(row => row.enabled || row.id === selected)
      .map(row => choice(row.id, row.path + (row.enabled ? '' : '（已停用）'))),
    ...(selected && !rows.some(row => row.id === selected) ? [choice(selected, '原有部门（已停用或不可选）')] : []),
  ]
}

export function legacyGroupOf(departments: Department[], id: string | null | undefined) {
  const byId = new Map(departments.map(department => [department.id, department]))
  const visited = new Set<string>()
  let department = id ? byId.get(id) : undefined
  while (department && !visited.has(department.id)) {
    if (department.legacyDutyGroup) return department.legacyDutyGroup
    visited.add(department.id)
    department = department.parentId ? byId.get(department.parentId) : undefined
  }
  return ''
}

export function positionChoices(catalog: OrganizationCatalog, selected: string[], allowAdd = true) {
  const departments = new Map(departmentTree(catalog.departments).map(row => [row.id, row]))
  const rows = catalog.positions.map(position => {
    const department = departments.get(position.departmentId)
    const active = position.isActive !== false && Boolean(department?.enabled)
    const checked = selected.includes(position.code)
    return {
      code: position.code, name: position.name, department: department?.path ?? '', active, checked,
      disabled: !checked && (!active || !allowAdd),
    }
  }).filter(row => row.active || row.checked)
  for (const code of selected) {
    if (!rows.some(row => row.code === code)) rows.push({ code, name: '原有职务', department: '', active: false, checked: true, disabled: false })
  }
  return rows
}
