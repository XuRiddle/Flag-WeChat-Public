import { api, requireUser } from '../../lib/api'
import { chinaDate, dateTimeLabel } from '../../lib/format'
import { canManageMembers, canManageOrganization, canReadMembers } from '../../lib/management-access'
import { accountRoles, colleges, dutyGroups, grades, memberAccountState, memberIdentity, memberTypes,
  positionsForGroup, presidiumPositions, type MemberRecord, type Organization, type OrganizationMember } from '../../lib/member-admin'
import { choice, fieldChanges, formSections, profileFields, updateField, type FieldDef, type FieldSection } from '../../lib/profile-fields'
import { departmentChoices, departmentTree, legacyGroupOf, positionChoices, readCatalog, type OrganizationCatalog } from '../../lib/organization'
import { currentAccent } from '../../lib/skin'
import { confirmAction, feedback, messageOf, routeParam, type Input, type NumberPicker, type Tap } from '../../lib/ui'

const personFields: FieldDef[] = [
  { key: 'displayName', label: '姓名', max: 80 }, { key: 'studentNo', label: '学号', max: 40 },
  { key: 'gradeLabel', label: '年级', choices: grades },
]
const emptyOrganization = { memberType: 'reserve_first', dutyGroup: '', primaryDepartmentId: '', squadronId: '', positionCodes: [] as string[] }
type Office = typeof emptyOrganization
type SwitchEvent = WechatMiniprogram.CustomEvent<{ value: boolean }>
type PositionEvent = WechatMiniprogram.CustomEvent<{ value: string[] }>
type AccountForm = { role: string; joinedOn: string; leftOn: string; accountPermanent: boolean; isActive: boolean; notes: string }

function accountForm(member: MemberRecord | null): AccountForm {
  return {
    role: member?.role ?? 'member', joinedOn: member?.joinedOn ?? (member ? '' : chinaDate()), leftOn: member?.leftOn ?? '',
    accountPermanent: member?.accountPermanent ?? false, isActive: member?.isActive ?? true,
    notes: typeof member?.notes === 'string' ? member.notes : '',
  }
}

Page({
  data: {
    id: '', creating: false, loading: true, ready: false, error: '', orgError: '', actionError: '',
    saving: false, confirming: false, seconds: 0, tab: 'profile', profileDirty: false, showMeasurements: false,
    member: null as MemberRecord | null, identity: '', state: null as ReturnType<typeof memberAccountState> | null,
    archiveDate: '', self: false, sections: [] as FieldSection[], username: '', initialPassword: '',
    account: accountForm(null), roleChoices: accountRoles, roleIndex: 0, canEditRole: false, canEditProfile: false, fullAccountEditor: false,
    organizationMember: null as OrganizationMember | null, semester: null as Organization['semester'],
    canEditOffice: false, canDepart: false, canReactivate: false, office: { ...emptyOrganization }, officeDirty: false,
    memberTypes, dutyGroups, squadrons: [choice('', '未分配')], positions: [] as Array<{ code: string; name: string }>,
    visiblePositions: [] as Array<{ code: string; name: string; checked: boolean; department?: string; disabled?: boolean }>,
    typeIndex: 0, groupIndex: 0, squadronIndex: 0, hasCatalog: false, canOpenAppointments: false,
  },
  visible: false,
  revisitAppointments: false,
  catalog: null as OrganizationCatalog | null,
  departureTimer: undefined as ReturnType<typeof setInterval> | undefined,

  onLoad(options) {
    const id = routeParam(options?.id)
    const creating = options?.create === '1' && !id
    this.setData({ id, creating })
    if (creating) wx.setNavigationBarTitle({ title: '新增队员' })
    return this.load()
  },
  onShow() {
    this.visible = true
    if (this.revisitAppointments) { this.revisitAppointments = false; return this.load() }
  },
  onHide() { this.visible = false; this.cancelDeparture() },
  onUnload() { this.visible = false; this.cancelDeparture() },

  async load() {
    const { creating, id } = this.data
    this.setData({ loading: true, ready: false, error: '', actionError: '', orgError: '' })
    try {
      if (!creating && !id) throw new Error('缺少有效的队员信息')
      const user = await requireUser({ memberOnly: true })
      if (!user) return
      const canEditProfile = canManageMembers(user)
      if (creating ? !canEditProfile : !canReadMembers(user)) throw new Error('当前账号没有队员管理权限')
      const canReadOrganization = user.capabilities.some(code => /^organization\.structure\.(?:read|manage)$/.test(code))
      const [members, organization, catalog] = await Promise.all([
        creating ? Promise.resolve([]) : api<MemberRecord[]>('/members'),
        canReadOrganization ? api<Organization>('/organization').catch(error => {
          this.setData({ orgError: messageOf(error) })
          return null
        }) : Promise.resolve(null),
        readCatalog().catch(error => {
          if (creating) throw error
          this.setData({ orgError: messageOf(error) })
          return null
        }),
      ])
      this.catalog = catalog
      const member = members.find(item => item.id === id) ?? null
      if (!creating && !member) throw new Error('当前名单中找不到该队员')
      const account = accountForm(member)
      const fullAccountEditor = user.role === 'admin' || user.systemAccessLevel === 'DEVELOPER'
      const roleOptions = !fullAccountEditor ? accountRoles.filter(item => item.value === account.role)
        : creating ? accountRoles : accountRoles.filter(option => (option.value === 'observer') === (member?.role === 'observer'))
      const roleChoices = roleOptions.some(option => option.value === account.role) ? roleOptions : [...roleOptions, choice(account.role, '原有账号类别')]
      const organizationMember = organization?.members.find(item => item.id === id) ?? null
      const semester = organization?.semester ?? null
      const manageOrganization = canManageOrganization(user, semester?.status)
      const self = user.id === id
      const office = organizationMember ? {
        memberType: organizationMember.memberType, dutyGroup: organizationMember.dutyGroup ?? '',
        primaryDepartmentId: organizationMember.primaryDepartmentId ?? '',
        squadronId: organizationMember.squadronId ?? '', positionCodes: organizationMember.positionCodes,
      } : { ...emptyOrganization }
      const typeChoices = office.memberType === 'retired' ? [...memberTypes, choice('retired', '已退役')] : memberTypes
      const groupChoices = catalog ? departmentChoices(catalog.departments, '未分配主部门', office.primaryDepartmentId)
        : organization ? [dutyGroups[0], ...organization.dutyGroups.map(item => choice(item.code, item.name))] : dutyGroups
      const squadrons = [choice('', '未分配'), ...(organization?.squadrons ?? [])
        .filter(item => item.status === 'ACTIVE' || item.id === office.squadronId)
        .map(item => choice(item.id, item.name + (item.status === 'ACTIVE' ? '' : '（已归档）')))]
      this.setData({
        member, ready: true, self, identity: member ? memberIdentity(member) : '',
        state: member ? memberAccountState(member) : null, archiveDate: member?.departedAt ? dateTimeLabel(member.departedAt) : '',
        account, roleChoices, roleIndex: roleChoices.findIndex(option => option.value === account.role),
        canEditRole: canEditProfile && !member?.departureId && roleChoices.length > 1, canEditProfile, fullAccountEditor,
        sections: formSections([{ title: '队员档案', items: personFields }, ...profileFields], member ?? {}, colleges),
        profileDirty: false, username: '', initialPassword: '',
        semester, organizationMember, memberTypes: typeChoices, dutyGroups: groupChoices, squadrons,
        positions: organization?.positionOptions ?? [],
        hasCatalog: Boolean(catalog),
        canEditOffice: Boolean(manageOrganization && organizationMember && member?.role !== 'observer' && !member?.departureId && !this.data.orgError),
        canOpenAppointments: Boolean(catalog && organizationMember && member?.role !== 'observer' && !member?.departureId
          && (manageOrganization || user.systemAccessLevel === 'DEVELOPER')),
        canDepart: Boolean(manageOrganization && member?.isActive && !member.departureId && !self && member.role !== 'observer'
          && organizationMember?.memberType !== 'retired' && organizationMember?.updatedAt),
        canReactivate: Boolean(manageOrganization && member?.departureId),
      })
      this.updateOffice(office, false)
    } catch (error) {
      this.setData({ error: messageOf(error) })
    } finally {
      this.setData({ loading: false })
    }
  },

  async chooseTab(event: Tap) {
    const tab = event.currentTarget.dataset.tab
    if (tab === this.data.tab || this.data.loading || this.data.saving || this.data.confirming || this.data.seconds) return
    const dirty = this.data.tab === 'profile' ? this.data.profileDirty : this.data.officeDirty
    if (dirty && !await confirmAction('放弃未保存的修改？', '切换栏目后，本次修改将被清除。')) return
    this.setData({ tab, actionError: '' })
    wx.pageScrollTo({ scrollTop: 0, duration: 0 })
    if (dirty) return this.load()
  },

  toggleMeasurements() { this.setData({ showMeasurements: !this.data.showMeasurements }) },

  changeText(event: Input) { this.setField(event.currentTarget.dataset.key, event.detail.value) },
  changeChoice(event: NumberPicker) {
    const key = event.currentTarget.dataset.key
    const field = this.data.sections.flatMap(section => section.items).find(item => item.key === key)
    const option = field?.choices?.[Number(event.detail.value)]
    if (option) this.setField(key, option.value)
  },

  setField(key: string, value: string) {
    if (this.data.saving || !this.data.canEditProfile || this.data.member?.departureId) return
    this.setData({ sections: updateField(this.data.sections, key, value), actionError: '' })
    this.updateProfileDirty()
  },

  changeCredential(event: Input) {
    if (!this.data.creating || this.data.saving) return
    if (event.currentTarget.dataset.key === 'username') this.setData({ username: event.detail.value, actionError: '' })
    else this.setData({ initialPassword: event.detail.value, actionError: '' })
  },

  changeRole(event: NumberPicker) {
    const roleIndex = Number(event.detail.value)
    const role = this.data.roleChoices[roleIndex]?.value
    if (!role || !this.data.canEditRole || this.data.saving) return
    this.setData({ roleIndex, 'account.role': role, actionError: '' })
    if (this.data.creating) this.updateOffice(role === 'observer' ? { ...emptyOrganization } : this.data.office, true)
    this.updateProfileDirty()
  },

  changeDate(event: Input) { this.setDate(event.currentTarget.dataset.key, event.detail.value) },
  clearDate(event: Tap) { this.setDate(event.currentTarget.dataset.key, '') },
  setDate(key: string, value: string) {
    if (this.data.saving || !this.data.canEditProfile || this.data.member?.departureId) return
    if (key === 'joinedOn') this.setData({ 'account.joinedOn': value, actionError: '' })
    else if (key === 'leftOn') this.setData({ 'account.leftOn': value, actionError: '' })
    this.updateProfileDirty()
  },

  changeAccountFlag(event: SwitchEvent) {
    if (this.data.saving || !this.data.canEditProfile || !this.data.fullAccountEditor || this.data.member?.departureId) return
    const key = event.currentTarget.dataset.key
    if (key === 'accountPermanent') this.setData({ 'account.accountPermanent': event.detail.value, actionError: '' })
    if (key === 'isActive' && !this.data.self) this.setData({ 'account.isActive': event.detail.value, actionError: '' })
    this.updateProfileDirty()
  },

  changeNotes(event: Input) {
    if (!this.data.canEditProfile || this.data.saving) return
    this.setData({ 'account.notes': event.detail.value, actionError: '' })
    this.updateProfileDirty()
  },

  updateProfileDirty() {
    const previous = accountForm(this.data.member)
    const { account, sections } = this.data
    const changed = (Object.keys(account) as Array<keyof AccountForm>).some(key => account[key] !== previous[key])
    this.setData({ profileDirty: changed || sections.some(section => section.items.some(field => field.original !== field.value.trim())) })
  },

  async saveProfile() {
    const { member, creating, username, initialPassword, sections, account, office, saving, confirming, profileDirty } = this.data
    if (!this.data.canEditProfile || saving || confirming || member?.departureId || !creating && (!member || !profileDirty)) return
    this.setData({ actionError: '', saving: true })
    let refresh = false
    try {
      const data = fieldChanges(sections)
      const name = typeof data.displayName === 'string' ? data.displayName : 'displayName' in data ? '' : member?.displayName ?? ''
      if (name.length < 2) throw new Error('姓名至少需要两个字符')
      if ('email' in data && typeof data.email === 'string' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) {
        throw new Error('请填写有效的邮箱地址')
      }
      const previous = accountForm(member)
      if (!account.accountPermanent && account.leftOn && account.joinedOn && account.leftOn < account.joinedOn
          && (creating || account.leftOn !== previous.leftOn || account.joinedOn === previous.joinedOn)) {
        throw new Error('离队日期不能早于入队日期')
      }
      if (creating) {
        if (username.trim().length < 3) throw new Error('账号至少需要三个字符')
        if (initialPassword.length < 8) throw new Error('请设置至少八位的初始密码')
        if (account.role !== 'observer' && office.memberType === 'formal' && !(this.catalog ? office.primaryDepartmentId : office.dutyGroup)) {
          throw new Error(this.catalog ? '正式役必须选择主部门' : '正式役必须选择所属组别')
        }
        data.username = username.trim()
        data.initialPassword = initialPassword
        data.role = account.role
        data.memberType = account.role === 'observer' ? 'retired' : office.memberType
        if (account.role !== 'observer' && office.dutyGroup) data.dutyGroup = office.dutyGroup
        if (account.role !== 'observer' && this.catalog && office.primaryDepartmentId) data.primaryDepartmentId = office.primaryDepartmentId
        if (account.role !== 'observer' && office.positionCodes.length) data.positionCodes = office.positionCodes
        data.joinedOn = account.joinedOn || null
        if (account.leftOn && !account.accountPermanent) data.leftOn = account.leftOn
        if (account.accountPermanent) data.accountPermanent = true
      } else {
        if (account.role !== previous.role) {
          if (account.role === 'member' && member?.positionCodes.some(code => presidiumPositions.includes(code))) {
            throw new Error('请先在归属设置中解除主席团职务，再修改账号类别')
          }
          data.role = account.role
        }
        if (account.joinedOn !== previous.joinedOn) data.joinedOn = account.joinedOn || null
        if (!account.accountPermanent && account.leftOn !== previous.leftOn) data.leftOn = account.leftOn || null
        if (account.accountPermanent !== previous.accountPermanent) data.accountPermanent = account.accountPermanent
        if (account.isActive !== previous.isActive) data.isActive = account.isActive
        if (account.notes.trim() !== previous.notes) data.notes = account.notes.trim() || null
        if (!Object.keys(data).length) {
          this.setData({ profileDirty: false })
          return
        }
        if (('role' in data || 'isActive' in data) && !await confirmAction('确认更新账号？', '本次保存会改变该队员的账号类别或启用状态。')) return
      }
      if (!this.visible) return
      const result = await api<{ id?: string; message: string }>(creating ? '/members' : '/members/' + this.data.id,
        { method: creating ? 'POST' : 'PATCH', data })
      this.setData({ initialPassword: '', profileDirty: false })
      if (creating && routeParam(result.id)) {
        this.setData({ creating: false, id: routeParam(result.id) })
        wx.setNavigationBarTitle({ title: '队员资料' })
      }
      refresh = true
      feedback(result.message)
    } catch (error) {
      this.setData({ actionError: messageOf(error) })
    } finally {
      if (refresh && this.visible) await this.load()
      this.setData({ saving: false })
    }
  },

  changeOfficeChoice(event: NumberPicker) {
    if (this.data.saving || this.data.confirming || this.data.seconds || !this.data.creating && !this.data.canEditOffice) return
    const index = Number(event.detail.value)
    const key = event.currentTarget.dataset.key
    const office = { ...this.data.office }
    if (key === 'memberType') office.memberType = this.data.memberTypes[index]?.value ?? office.memberType
    if (key === 'dutyGroup') {
      const selection = this.data.dutyGroups[index]?.value
      const catalog: OrganizationCatalog | null = this.catalog
      if (catalog && selection !== undefined) {
        if (selection && !departmentTree(catalog.departments).some(item => item.id === selection && item.enabled)) return
        office.primaryDepartmentId = selection
        office.dutyGroup = legacyGroupOf(catalog.departments, selection)
      } else office.dutyGroup = selection ?? office.dutyGroup
    }
    if (key === 'squadronId') office.squadronId = this.data.squadrons[index]?.value ?? office.squadronId
    this.updateOffice(office)
  },

  changePositions(event: PositionEvent) {
    if (this.data.saving || this.data.confirming || this.data.seconds || !this.data.creating && !this.data.canEditOffice) return
    const allowed = new Set(this.data.visiblePositions.filter(item => !item.disabled).map(item => item.code))
    this.updateOffice({ ...this.data.office, positionCodes: event.detail.value.filter(code => allowed.has(code)) })
  },

  updateOffice(office: Office, clearError = true) {
    const current = this.data.organizationMember
    const catalog: OrganizationCatalog | null = this.catalog
    const allowedCodes = positionsForGroup(office.dutyGroup, office.memberType, this.data.account.role)
    const positionCodes = catalog ? office.positionCodes : office.positionCodes.filter(code => allowedCodes.includes(code))
    const visiblePositions = catalog ? positionChoices(catalog, positionCodes, office.memberType !== 'retired')
      : this.data.positions.filter(option => allowedCodes.includes(option.code)).map(option => ({ ...option, checked: positionCodes.includes(option.code) }))
    const officeDirty = Boolean(current && (office.memberType !== current.memberType || office.dutyGroup !== (current.dutyGroup ?? '')
      || office.primaryDepartmentId !== (current.primaryDepartmentId ?? '')
      || office.squadronId !== (current.squadronId ?? '') || positionCodes.length !== current.positionCodes.length
      || positionCodes.some(code => !current.positionCodes.includes(code))))
    this.setData({
      office: { ...office, positionCodes }, officeDirty, visiblePositions,
      typeIndex: Math.max(0, this.data.memberTypes.findIndex(option => option.value === office.memberType)),
      groupIndex: Math.max(0, this.data.dutyGroups.findIndex(option => option.value === (catalog ? office.primaryDepartmentId : office.dutyGroup))),
      squadronIndex: Math.max(0, this.data.squadrons.findIndex(option => option.value === office.squadronId)),
      ...(clearError ? { actionError: '' } : {}),
    })
  },

  async saveOffice() {
    const { officeDirty, canEditOffice, saving, confirming, seconds, office, id } = this.data
    if (!officeDirty || !canEditOffice || saving || confirming || seconds) return
    this.setData({ saving: true, actionError: '' })
    try {
      if (office.memberType === 'formal' && !(this.catalog ? office.primaryDepartmentId : office.dutyGroup)) {
        throw new Error(this.catalog ? '正式役必须选择主部门' : '正式役必须选择所属组别')
      }
      if (!this.catalog && ['LOGISTICS', 'PUBLICITY'].some(group => office.positionCodes.includes(group + '_LEAD')
        && office.positionCodes.includes(group + '_MEMBER'))) throw new Error('同一组的组长和组员请选择一项')
      const { primaryDepartmentId, ...legacyOffice } = office
      const result = await api<{ message: string }>('/organization/members/' + id, {
        method: 'PATCH', data: { ...legacyOffice, dutyGroup: office.dutyGroup || null, squadronId: office.squadronId || null,
          ...(this.catalog ? { primaryDepartmentId: primaryDepartmentId || null } : {}) },
      })
      feedback(result.message)
      if (this.visible) await this.load()
    } catch (error) {
      this.setData({ actionError: messageOf(error) })
    } finally {
      this.setData({ saving: false })
    }
  },

  openAppointments() {
    if (!this.data.canOpenAppointments || this.data.officeDirty || this.data.saving || !this.data.id) return
    this.revisitAppointments = true
    wx.navigateTo({ url: '/pages/appointments/index?id=' + this.data.id, fail: () => { this.revisitAppointments = false } })
  },

  async startDeparture() {
    const { id, member, canDepart, organizationMember, semester, officeDirty, confirming, saving, seconds } = this.data
    if (!canDepart || !member || !organizationMember || !semester || officeDirty || confirming || saving || seconds) return
    this.setData({ confirming: true, actionError: '' })
    try {
      const confirmation = await new Promise<string | null>(resolve => wx.showModal({
        title: '输入「确认离队」', content: '将归档 ' + member.displayName + ' 的资料并停用账号。',
        editable: true, placeholderText: '确认离队', confirmColor: currentAccent(),
        success: response => resolve(response.confirm ? (response.content ?? '').trim() : null),
        fail: () => resolve(null),
      }))
      if (!this.visible || confirmation === null) return
      if (confirmation !== '确认离队') { feedback('请输入「确认离队」'); return }
      const accepted = await confirmAction('确定办理退队？', '当前学期考勤资格和账号将停用，历史记录会保留，待处理的请假和销假会撤销。')
      if (!accepted || !this.visible) return
      this.setData({ seconds: 3 })
      this.departureTimer = setInterval(() => {
        if (this.data.seconds > 1) {
          this.setData({ seconds: this.data.seconds - 1 })
          return
        }
        this.cancelDeparture()
        if (this.visible) void this.changeDeparture(id, 'depart', { confirmation, semesterId: semester.id, expectedUpdatedAt: organizationMember.updatedAt })
      }, 1000)
    } finally {
      this.setData({ confirming: false })
    }
  },

  cancelDeparture() {
    if (this.departureTimer === undefined) return
    clearInterval(this.departureTimer)
    this.departureTimer = undefined
    this.setData({ seconds: 0 })
  },

  async reactivate() {
    const { id, member, canReactivate, confirming, saving } = this.data
    if (!canReactivate || !member?.departureId || confirming || saving) return
    this.setData({ confirming: true, actionError: '' })
    try {
      const accepted = await confirmAction('重新启用队员？', '将恢复 ' + member.displayName + ' 的账号和当前学期资格。离队期间的考勤不会补记。')
      if (accepted && this.visible) await this.changeDeparture(id, 'reactivate', { departureId: member.departureId })
    } finally {
      this.setData({ confirming: false })
    }
  },

  async changeDeparture(id: string, action: 'depart' | 'reactivate', data: Record<string, unknown>) {
    this.setData({ saving: true, actionError: '' })
    try {
      const result = await api<{ message: string }>('/members/' + id + '/' + action, { method: 'POST', data })
      feedback(result.message)
      if (this.visible) await this.load()
    } catch (error) {
      this.setData({ actionError: messageOf(error) })
    } finally {
      this.setData({ saving: false })
    }
  },
})
