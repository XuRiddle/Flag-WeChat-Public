import { api, ApiError, requireUser } from '../../lib/api'
import { memberLabel } from '../../lib/format'
import { canReadAppointments } from '../../lib/management-access'
import { departmentChoices, departmentTree, positionChoices, readCatalog, type AppointmentMember, type Appointments, type OrganizationCatalog } from '../../lib/organization'
import { feedback, messageOf, routeParam, type Input, type NumberPicker } from '../../lib/ui'

type Checks = WechatMiniprogram.CustomEvent<{ value: string[] }>
const choicesChanged = (previous: string[], next: string[]) => previous.length !== next.length || previous.some(value => !next.includes(value))

Page({
  data: {
    loading: true, saving: false, error: '', actionError: '', conflicted: false, ready: false, canManage: false,
    semester: '', search: '', member: null as AppointmentMember | null, matches: [] as { id: string; label: string }[],
    memberIndex: 0, primaryId: '', primaryIndex: 0, primaryLabel: '', departments: [] as ReturnType<typeof departmentChoices>,
    secondary: [] as { id: string; label: string; checked: boolean; required: boolean }[],
    positions: [] as ReturnType<typeof positionChoices>, dirty: false,
  },
  catalog: null as OrganizationCatalog | null,
  members: [] as AppointmentMember[],
  secondaryIds: [] as string[],
  positionCodes: [] as string[],
  selectedId: '',
  active: true,
  loading: false,

  onLoad(query) { this.selectedId = routeParam(query.id); return this.load() },
  onUnload() { this.active = false },
  async onPullDownRefresh() { try { await this.load() } finally { wx.stopPullDownRefresh() } },
  async load() {
    if (this.loading || this.data.saving) return
    this.loading = true
    this.setData({ loading: true, ready: false, error: '', actionError: '', conflicted: false })
    try {
      const user = await requireUser({ memberOnly: true })
      if (!user || !this.active) return
      if (!canReadAppointments(user)) throw new Error('当前账号无权查看成员任职')
      const [catalog, result] = await Promise.all([readCatalog(), api<Appointments>('/organization/appointments')])
      if (!this.active) return
      if (!catalog) throw new Error('当前服务尚未启用自定义队伍架构')
      this.catalog = catalog
      this.members = result.members
      this.setData({ ready: true, semester: result.semester?.name ?? '未设置学期',
        canManage: Boolean(result.canManage && ['ACTIVE', 'REVIEW'].includes(result.semester?.status ?? '')) })
      this.openMember(result.members.find(item => item.id === this.selectedId) ?? null)
    } catch (error) {
      if (this.active) this.setData({ error: error instanceof ApiError && error.status === 404
        ? '当前服务尚未启用成员任职' : messageOf(error) })
    } finally {
      this.loading = false
      if (this.active) this.setData({ loading: false })
    }
  },
  editSearch(event: Input) { this.updateSearch(event.detail.value) },
  updateSearch(search: string) {
    const query = search.trim().toLowerCase()
    const members: AppointmentMember[] = this.members
    const matches = [{ id: '', label: '请选择成员' }, ...members
      .filter(member => !query || (member.displayName + ' ' + member.username).toLowerCase().includes(query))
      .map(member => ({ id: member.id, label: member.displayName + ' · ' + memberLabel(member.memberType) }))]
    this.setData({ search, matches, memberIndex: Math.max(0, matches.findIndex(member => member.id === this.selectedId)) })
  },
  chooseMember(event: NumberPicker) {
    if (this.data.saving) return
    const id = this.data.matches[Number(event.detail.value)]?.id
    const members: AppointmentMember[] = this.members
    this.openMember(members.find(item => item.id === id) ?? null)
  },
  openMember(member: AppointmentMember | null) {
    this.selectedId = member?.id ?? ''
    this.secondaryIds = member?.departmentIds.filter(id => id !== member.primaryDepartmentId) ?? []
    this.positionCodes = [...(member?.positionCodes ?? [])]
    this.setData({ member, primaryId: member?.primaryDepartmentId ?? '', actionError: '', conflicted: false })
    this.updateSearch(this.data.search)
    this.render()
  },
  choosePrimary(event: NumberPicker) {
    if (this.data.saving || this.data.conflicted) return
    const choice = this.data.departments[Number(event.detail.value)]
    if (!choice || !this.catalog || choice.value && !departmentTree(this.catalog.departments).some(node => node.id === choice.value && node.enabled)) return
    const oldPrimary = this.data.primaryId
    if (oldPrimary && oldPrimary !== choice.value) this.secondaryIds = [...new Set([...this.secondaryIds, oldPrimary])]
    this.secondaryIds = this.secondaryIds.filter((id: string) => id !== choice.value)
    this.setData({ primaryId: choice.value, actionError: '' })
    this.render()
  },
  chooseSecondary(event: Checks) {
    if (this.data.saving || this.data.conflicted) return
    const checked = new Set(event.detail.value)
    this.secondaryIds = this.data.secondary.filter(row => row.required || checked.has(row.id)).map(row => row.id)
    this.render()
  },
  choosePositions(event: Checks) {
    if (this.data.saving || this.data.conflicted) return
    const allowed = new Set(this.data.positions.filter(position => !position.disabled).map(position => position.code))
    this.positionCodes = event.detail.value.filter(code => allowed.has(code))
    this.render()
  },
  render() {
    const { member, primaryId } = this.data
    const catalog: OrganizationCatalog | null = this.catalog
    if (!catalog || !member) return
    const tree = departmentTree(catalog.departments)
    const requiredIds = new Set(catalog.positions.filter(position => position.isActive !== false && this.positionCodes.includes(position.code))
      .map(position => position.departmentId))
    const departments = departmentChoices(catalog.departments, '未分配主部门', primaryId)
    const primaryIndex = Math.max(0, departments.findIndex(item => item.value === primaryId))
    const secondary = tree.filter(row => row.id !== primaryId && (row.enabled || this.secondaryIds.includes(row.id))).map(row => ({
      id: row.id, label: row.path, required: requiredIds.has(row.id),
      checked: requiredIds.has(row.id) || this.secondaryIds.includes(row.id),
    }))
    const ids = secondary.filter(row => row.checked).map(row => row.id)
    if (primaryId) ids.push(primaryId)
    this.setData({ departments, primaryIndex, primaryLabel: departments[primaryIndex].label, secondary,
      positions: positionChoices(catalog, this.positionCodes, member.memberType !== 'retired'),
      dirty: primaryId !== (member.primaryDepartmentId ?? '') || choicesChanged(member.departmentIds, ids)
        || choicesChanged(member.positionCodes, this.positionCodes),
    })
  },
  async save() {
    const { member, primaryId, canManage, dirty, saving, conflicted } = this.data
    if (!this.catalog || !member || !canManage || !dirty || saving || conflicted || member.role === 'observer') return
    if ((member.memberType === 'formal' && !primaryId)
      || (primaryId && !departmentTree(this.catalog.departments).some(node => node.id === primaryId && node.enabled))) {
      this.setData({ actionError: '请选择可用的主部门' })
      return
    }
    this.setData({ saving: true, actionError: '' })
    try {
      const result = await api<{ message: string }>('/organization/members/' + member.id + '/appointments', {
        method: 'PATCH', data: {
          primaryDepartmentId: primaryId || null,
          departmentIds: this.data.secondary.filter(row => row.checked).map(row => row.id),
          positionCodes: this.positionCodes,
          expectedUpdatedAt: member.updatedAt, expectedSchemaRevision: this.catalog.revision,
        },
      })
      if (!this.active) return
      feedback(result.message)
      this.setData({ saving: false })
      await this.load()
    } catch (error) {
      if (this.active) this.setData({ actionError: messageOf(error), conflicted: error instanceof ApiError && error.status === 409 })
    } finally {
      if (this.active) this.setData({ saving: false })
    }
  },
})
