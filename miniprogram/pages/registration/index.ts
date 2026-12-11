import { api } from '../../lib/api'
import { collegeNames } from '../../lib/colleges'
import { memberLabel } from '../../lib/format'
import { departmentTree, legacyGroupOf, positionChoices, readCatalog, type OrganizationCatalog } from '../../lib/organization'
import { feedback, messageOf, type Input, type NumberPicker, type Tap } from '../../lib/ui'

type Options = { accepting: boolean; allowedCategories: string[]; message: string; semester: { name: string } | null }
type RegistrationProfile = {
  displayName: string; college: string; gradeLabel: string; memberType: string; dutyGroup: string;
  primaryDepartmentId?: string | null; positionCodes: string[]; phone: string; email: string; organizationNote: string; notes: string;
}
type Application = Partial<RegistrationProfile> & {
  id: string; studentNo: string; revision: number; status: string;
  reviewNote: string | null; updatedAt: string; mustChangePassword: boolean;
}
type Option = { code: string; label: string }
type SelectKey = 'college' | 'gradeLabel' | 'memberType' | 'dutyGroup' | 'primaryDepartmentId'
const option = (code: string, label = code): Option => ({ code, label })
const colleges = collegeNames.map(name => option(name))
const grades = ['大一', '大二', '大三', '大四'].map(name => option(name))
const groups = [
  option('', '未分组'), option('TRAINING', '训练组'), option('LOGISTICS', '后勤组'),
  option('PUBLICITY', '活动宣教组'), option('PRESIDIUM', '主席团'),
]
const positions: Record<string, Option[]> = {
  TRAINING: [option('SQUAD_CAPTAIN', '分队长'), option('SABER_BEARER', '刀手')],
  LOGISTICS: [option('LOGISTICS_LEAD', '后勤组组长'), option('LOGISTICS_MEMBER', '后勤组组员')],
  PUBLICITY: [option('PUBLICITY_LEAD', '活动宣教组组长'), option('PUBLICITY_MEMBER', '活动宣教组组员')],
  PRESIDIUM: [option('CAPTAIN', '大队长'), option('COACH', '教练员'), option('POLITICAL_COMMISSAR', '政委'), option('SECRETARY_GENERAL', '秘书长')],
}
const states: Record<string, string> = { PENDING: '待审核', APPROVED: '审核通过', REJECTED: '待修改' }
const texts = ['displayName', 'phone', 'email', 'organizationNote', 'notes'] as const

function profileFrom(application?: Application): RegistrationProfile {
  return {
    displayName: application?.displayName ?? '', college: application?.college ?? '', gradeLabel: application?.gradeLabel ?? '',
    memberType: application?.memberType ?? '', dutyGroup: application?.dutyGroup ?? '', positionCodes: application?.positionCodes ?? [],
    ...(application?.primaryDepartmentId ? { primaryDepartmentId: application.primaryDepartmentId } : {}),
    phone: application?.phone ?? '', email: application?.email ?? '',
    organizationNote: application?.organizationNote ?? '', notes: application?.notes ?? '',
  }
}

function categoryOf(profile: RegistrationProfile) {
  if (profile.dutyGroup === 'PRESIDIUM' || profile.positionCodes.some(code => positions.PRESIDIUM.some(item => item.code === code))) return 'PRESIDIUM'
  return profile.memberType.startsWith('reserve') ? 'RESERVE' : 'FORMAL'
}

type Picker = { key: SelectKey; caption: string; choices: Option[]; selection: number; text: string }

Page({
  data: {
    mode: 'new', loading: false, saving: false, error: '', optionsError: '',
    options: null as Options | null,
    studentNo: '', password: '', newPassword: '',
    profile: profileFrom(), pickers: [] as Picker[], roles: [] as Array<Option & { checked: boolean; disabled?: boolean; department?: string }>,
    application: null as Application | null, applicationLabel: '',
  },
  catalog: null as OrganizationCatalog | null,

  onLoad(query) {
    this.setData({ mode: query.mode === 'query' ? 'query' : 'new' })
    return this.loadOptions()
  },

  async loadOptions() {
    if (this.data.loading) return
    this.setData({ loading: true, options: null, optionsError: '' })
    try {
      const options = await api<Options>('/registration/options', { public: true })
      this.catalog = options.accepting ? await readCatalog(true) : null
      this.setData({ options })
      this.updatePickers(this.data.profile)
    } catch (error) {
      this.setData({ optionsError: messageOf(error) })
    } finally {
      this.setData({ loading: false })
    }
  },

  changeMode(event: Tap) {
    if (this.data.saving) return
    this.setData({ mode: event.currentTarget.dataset.mode, application: null, password: '', newPassword: '', error: '' })
    this.updatePickers(profileFrom())
  },

  input(event: Input) {
    if (this.data.saving) return
    const key = String(event.currentTarget.dataset.key)
    const value = event.detail.value
    if (key === 'studentNo' || key === 'password') {
      if (this.data.mode === 'revise' || this.data[key] === value) return
      this.setData({ [key]: value, application: null, applicationLabel: '', error: '' })
    } else if (key === 'newPassword') this.setData({ newPassword: value, error: '' })
    else if (texts.some(field => field === key)) this.setData({ ['profile.' + key]: value, error: '' })
  },

  updatePickers(profile: RegistrationProfile) {
    const categories = this.data.options?.allowedCategories ?? []
    const teamCategories = categories.includes('FORMAL') || categories.includes('RESERVE')
    const availableGroups = groups.filter(item => item.code === 'PRESIDIUM' ? categories.includes('PRESIDIUM') : teamCategories)
    const catalog: OrganizationCatalog | null = this.catalog
    const affiliations = catalog ? departmentTree(catalog.departments)
      .filter(row => row.enabled && (legacyGroupOf(catalog.departments, row.id) === 'PRESIDIUM' ? categories.includes('PRESIDIUM') : teamCategories))
      .map(row => option(row.id, row.path)) : []
    if (catalog && profile.primaryDepartmentId === undefined && profile.dutyGroup) {
      const matched = catalog.departments.find(item => item.legacyDutyGroup === profile.dutyGroup && affiliations.some(entry => entry.code === item.id))
      if (matched) profile = { ...profile, primaryDepartmentId: matched.id }
    }
    if (catalog && affiliations.length === 1 && profile.primaryDepartmentId === undefined) {
      profile = { ...profile, primaryDepartmentId: affiliations[0].code }
    }
    if (catalog && profile.primaryDepartmentId !== undefined) {
      profile = { ...profile, dutyGroup: legacyGroupOf(catalog.departments, profile.primaryDepartmentId) }
    }
    if (!catalog && availableGroups.length === 1 && !profile.dutyGroup) profile = { ...profile, dutyGroup: availableGroups[0].code }
    const presidium = profile.dutyGroup === 'PRESIDIUM'
    const memberTypes: Option[] = [
      ...(presidium || categories.includes('RESERVE') ? [option(profile.memberType === 'reserve_second' ? 'reserve_second' : 'reserve_first', '预备役')] : []),
      ...(presidium || categories.includes('FORMAL') ? [option('formal', '正式役'), option('retained', '留队')] : []),
    ]
    const roles = catalog
      ? positionChoices(catalog, profile.positionCodes, Boolean(profile.memberType)).filter(item => item.code !== 'TEAM_ADMIN' || item.checked)
        .map(item => ({
          code: item.code, label: item.name, department: item.department, checked: item.checked,
          disabled: item.disabled || (!item.checked && !categories.includes('PRESIDIUM') && positions.PRESIDIUM.some(role => role.code === item.code)),
        }))
      : (profile.memberType === 'formal' || presidium ? positions[profile.dutyGroup] ?? [] : []).map(item => ({
        ...item, checked: profile.positionCodes.includes(item.code),
      }))
    const picker = (key: SelectKey, caption: string, choices: Option[]): Picker => {
      const prior = profile[key] ?? ''
      const shown = key === 'dutyGroup' || !choices.length ? choices : [option('', '请选择'), ...choices]
      const selection = shown.findIndex(item => item.code === prior)
      const fallback = key === 'primaryDepartmentId' && prior ? '原有部门已停用或不可选' : key === 'memberType' && prior ? memberLabel(prior) : prior
      return { key, caption, choices: shown, selection, text: (selection >= 0 ? shown[selection].label : fallback) || '请选择' }
    }
    const gradeOptions = profile.gradeLabel && !grades.some(item => item.code === profile.gradeLabel)
      ? [...grades, option(profile.gradeLabel)] : grades
    this.setData({
      profile, roles,
      pickers: [
        picker('college', '书院', colleges), picker('gradeLabel', '年级', gradeOptions),
        catalog ? picker('primaryDepartmentId', '主部门', affiliations) : picker('dutyGroup', '组别', availableGroups),
        picker('memberType', '在队身份', memberTypes),
      ],
    })
  },

  select(event: NumberPicker) {
    const key = event.currentTarget.dataset.key as SelectKey
    const choices = this.data.pickers.find(item => item.key === key)?.choices ?? []
    const picked = choices[Number(event.detail.value)]
    if (!picked || (!picked.code && key !== 'dutyGroup' && key !== 'primaryDepartmentId') || this.data.saving) return
    const profile = { ...this.data.profile, [key]: picked.code }
    if (!this.catalog && (key === 'memberType' || key === 'dutyGroup')) profile.positionCodes = []
    if (key === 'gradeLabel' && !profile.memberType) {
      const preferred = picked.code === '大一' ? 'reserve_first' : 'formal'
      const allowed = this.data.pickers.find(item => item.key === 'memberType')?.choices.some(item => item.code === preferred)
      if (allowed) profile.memberType = preferred
    }
    this.setData({ error: '' })
    this.updatePickers(profile)
  },

  checkRoles(event: WechatMiniprogram.CustomEvent<{ value: string[] }>) {
    if (this.data.saving) return
    const group = this.data.profile.dutyGroup
    const prior = this.data.profile.positionCodes
    let positionCodes = event.detail.value.filter(code => this.data.roles.some(item => item.code === code && !item.disabled))
    if (!this.catalog && (group === 'LOGISTICS' || group === 'PUBLICITY') && positionCodes.length > 1) {
      positionCodes = positionCodes.filter(code => !prior.includes(code)).slice(0, 1)
    }
    this.updatePickers({ ...this.data.profile, positionCodes })
  },

  async query() {
    const { studentNo, password, saving } = this.data
    if (saving) return
    if (!/^\d{6,30}$/.test(studentNo.trim()) || password.length < 6) {
      this.setData({ error: '请输入学号与申请密码' })
      return
    }
    this.setData({ saving: true, error: '', application: null })
    try {
      const result = await api<{ application: Application }>('/registration/status', {
        method: 'POST', public: true, data: { studentNo: studentNo.trim(), password },
      })
      this.showApplication(result.application)
    } catch (error) {
      this.setData({ error: messageOf(error) })
    } finally {
      this.setData({ saving: false })
    }
  },

  edit() {
    const { application, studentNo, saving, mode } = this.data
    if (saving || mode !== 'query' || !application || application.studentNo !== studentNo.trim()
      || application.status === 'APPROVED' || !this.data.options?.accepting || !this.data.password) return
    this.setData({ mode: 'revise', error: '', newPassword: '' })
    this.updatePickers(profileFrom(application))
  },

  showApplication(application: Application) {
    this.setData({ application, mode: 'query', applicationLabel: states[application.status] ?? '已提交' })
  },

  async submit() {
    const { saving, profile, options, mode, password, studentNo, application, newPassword } = this.data
    if (saving || !options?.accepting || mode === 'query') return
    const revise = mode === 'revise'
    if (revise && (!application || application.studentNo !== studentNo.trim())) {
      this.setData({ mode: 'query', application: null, applicationLabel: '', error: '请重新查询要修改的申请' })
      return
    }
    const category = categoryOf(profile)
    if (!profile.displayName.trim() || !profile.college || !profile.memberType || !options.allowedCategories.includes(category)) {
      this.setData({ error: '请填写真实姓名、书院，并选择当前开放的组别和在队身份' })
      return
    }
    if (this.catalog) {
      const picker = this.data.pickers.find(item => item.key === 'primaryDepartmentId')
      if ((profile.memberType === 'formal' || profile.primaryDepartmentId)
        && !picker?.choices.some(item => item.code && item.code === profile.primaryDepartmentId)) {
        this.setData({ error: '请选择当前可用的主部门' })
        return
      }
    }
    if (!/^\d{6,30}$/.test(studentNo.trim()) || password.length < (revise ? 6 : 8)) {
      this.setData({ error: '请输入 6–30 位数字学号与有效的申请密码' })
      return
    }
    if (revise && (newPassword || application?.mustChangePassword) && newPassword.length < 8) {
      this.setData({ error: '新密码至少需要 8 位' })
      return
    }
    const { primaryDepartmentId, ...profileFields } = profile
    const payload = { ...profileFields, dutyGroup: profile.dutyGroup || null,
      ...(this.catalog ? { primaryDepartmentId: primaryDepartmentId || null } : {}) }
    const credentials = { studentNo: studentNo.trim(), password }
    this.setData({ saving: true, error: '' })
    try {
      const result = await api<{ message: string; application: Application }>(revise ? '/registration/revise' : '/registration', {
        method: 'POST', public: true, data: revise
          ? { ...credentials, expectedRevision: application?.revision, profile: payload, newPassword: newPassword || undefined }
          : { ...payload, ...credentials },
      })
      this.setData({ password: '', newPassword: '', profile: profileFrom() })
      this.showApplication(result.application)
      feedback(result.message)
    } catch (error) {
      this.setData({ error: messageOf(error) })
    } finally {
      this.setData({ saving: false })
    }
  },
})
