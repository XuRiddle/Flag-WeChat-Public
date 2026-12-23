import { api, ApiError, requireUser } from '../../lib/api'
import { departmentChoices, departmentTree, scopeLabels, type CapabilityOption, type OrganizationCatalog, type PositionGrant } from '../../lib/organization'
import { feedback, messageOf, type Input, type NumberPicker, type Tap } from '../../lib/ui'

type EditorKind = 'departments' | 'positions'
type CurrentMember = { id: string; displayName: string; currentPositionCodes?: string[] }
type Toggle = WechatMiniprogram.CustomEvent<{ value: boolean }>
type Editor = {
  kind: EditorKind; key: string; name: string; description: string; parent: string; sortOrder: string
  isActive: boolean; endAppointments: boolean; openAppointmentCount: number; grants: PositionGrant[]
}
const endpoint = '/developer/organization-schema'

Page({
  data: {
    loading: true, saving: false, error: '', actionError: '', ready: false, conflicted: false,
    selected: '', departments: [] as ReturnType<typeof departmentTree>, selectedName: '',
    positions: [] as { code: string; name: string; path: string; isActive: boolean; detail: string; holders: string }[],
    editor: null as Editor | null, parents: [] as ReturnType<typeof departmentChoices>, parentIndex: 0,
    capabilityChoices: [] as { code: string; label: string }[], capabilityIndex: 0,
    scopes: [] as { value: PositionGrant['scopeType']; label: string }[], scopeIndex: 0,
    grantAction: '', canSetGrant: false,
    grants: [] as { key: string; name: string; scope: string }[],
  },
  catalog: null as OrganizationCatalog | null,
  holders: {} as Record<string, string[]>,
  active: true,
  loading: false,

  onLoad() { return this.load() },
  onUnload() { this.active = false },
  async onPullDownRefresh() { try { await this.load() } finally { wx.stopPullDownRefresh() } },
  async load() {
    if (this.loading || this.data.saving) return
    this.loading = true
    this.setData({ loading: true, ready: false, error: '', actionError: '', editor: null, conflicted: false })
    try {
      const user = await requireUser({ memberOnly: true })
      if (!user || !this.active) return
      if (user.systemAccessLevel !== 'DEVELOPER') throw new Error('当前账号没有队伍架构设置权限')
      const canRead = user.capabilities.some(code => code === 'organization.structure.read' || code === 'organization.structure.manage')
      const [catalog, overview] = await Promise.all([
        api<OrganizationCatalog>(endpoint),
        canRead ? api<{ members: CurrentMember[] }>('/organization').catch(() => null) : null,
      ])
      const holders: Record<string, string[]> = {}
      for (const person of overview?.members ?? []) {
        for (const code of new Set(person.currentPositionCodes ?? [])) {
          if (!holders[code]) holders[code] = []
          holders[code].push(person.displayName)
        }
      }
      this.holders = holders
      if (this.active) this.install(catalog)
    } catch (error) {
      if (this.active) this.setData({ error: error instanceof ApiError && error.status === 404
        ? '当前服务尚未启用队伍架构设置' : messageOf(error) })
    } finally {
      this.loading = false
      if (this.active) this.setData({ loading: false })
    }
  },
  install(catalog: OrganizationCatalog) {
    this.catalog = catalog
    const selected = catalog.createdDepartmentId ?? this.data.selected
    const capabilities = catalog.capabilityOptions ?? []
    this.setData({ ready: true, editor: null, conflicted: false, actionError: '',
      departments: departmentTree(catalog.departments),
      capabilityChoices: capabilities.map(item => ({ code: item.code, label: (item.group ? item.group + ' · ' : '') + item.name })),
    })
    this.showDepartment(selected)
  },
  showDepartment(id: string) {
    const catalog: OrganizationCatalog | null = this.catalog
    const selected = this.data.departments.find(item => item.id === id)
    const paths = new Map(this.data.departments.map(item => [item.id, item.path]))
    const positions = (catalog?.positions ?? []).filter(position => !selected || position.departmentId === selected.id)
      .map(position => ({
        code: position.code, name: position.name, path: paths.get(position.departmentId) ?? '',
        isActive: position.isActive !== false,
        holders: this.holders[position.code]?.length === position.activeMemberCount
          ? (this.holders[position.code] ?? []).join('、') : '',
        detail: (position.activeMemberCount ?? 0) + ' 人在任 · ' + (position.grants?.length ?? 0) + ' 项授权',
      }))
    this.setData({ selected: selected?.id ?? '', selectedName: selected?.name ?? '全部部门', positions })
  },
  chooseDepartment(event: Tap) {
    if (this.data.editor || this.data.saving) return
    this.showDepartment(String(event.currentTarget.dataset.id ?? ''))
  },
  editDepartment(event: Tap) {
    const catalog: OrganizationCatalog | null = this.catalog
    if (!catalog || this.data.saving) return
    const key = event.currentTarget.dataset.id === 'selected' ? this.data.selected : ''
    const item = catalog.departments.find(department => department.id === key)
    if (event.currentTarget.dataset.id === 'selected' && !item) return
    this.openEditor({
      kind: 'departments', key: item?.id ?? '', name: item?.name ?? '', description: item?.description ?? '',
      parent: item ? item.parentId ?? '' : String(event.currentTarget.dataset.parent ?? ''),
      sortOrder: String(item?.sortOrder ?? 0), isActive: item?.isActive !== false,
      endAppointments: false, openAppointmentCount: 0, grants: [],
    })
  },
  editPosition(event: Tap) {
    const catalog: OrganizationCatalog | null = this.catalog
    if (!catalog || this.data.saving) return
    const key = String(event.currentTarget.dataset.code ?? '')
    const item = catalog.positions.find(position => position.code === key)
    this.openEditor({
      kind: 'positions', key: item?.code ?? '', name: item?.name ?? '', description: item?.description ?? '',
      parent: item?.departmentId ?? this.data.selected, sortOrder: String(item?.sortOrder ?? 0), isActive: item?.isActive !== false,
      endAppointments: false, openAppointmentCount: item?.openAppointmentCount ?? item?.activeMemberCount ?? 0,
      grants: [...(item?.grants ?? [])],
    })
  },
  openEditor(editor: Editor) {
    if (!this.catalog) return
    const exclude = new Set(editor.kind === 'departments' && editor.key ? [editor.key] : [])
    for (const row of this.data.departments) if (row.parentId && exclude.has(row.parentId)) exclude.add(row.id)
    const parents = departmentChoices(this.catalog.departments, editor.kind === 'departments' ? '无上级部门' : '选择所属部门', editor.parent)
      .filter(item => !exclude.has(item.value))
    this.setData({ editor, parents, parentIndex: Math.max(0, parents.findIndex(item => item.value === editor.parent)),
      actionError: '', conflicted: false })
    this.updateCapability(0)
    this.renderGrants(editor.grants)
    wx.nextTick(() => wx.pageScrollTo({ selector: '#catalog-editor', duration: 150 }))
  },
  closeEditor() {
    if (!this.data.saving) this.setData({ editor: null, actionError: '', conflicted: false })
  },
  editText(event: Input) {
    const key = String(event.currentTarget.dataset.key ?? '')
    if (this.data.editor && !this.data.saving && ['name', 'description', 'sortOrder'].includes(key)) {
      this.setData({ ['editor.' + key]: event.detail.value, actionError: '' })
    }
  },
  pickParent(event: NumberPicker) {
    if (!this.data.editor || this.data.saving) return
    const choice = this.data.parents[Number(event.detail.value)]
    if (!choice || (choice.value && !this.data.departments.some(row => row.id === choice.value && row.enabled))) return
    this.setData({ 'editor.parent': choice.value, parentIndex: Number(event.detail.value), actionError: '' })
  },
  setActive(event: Toggle) {
    if (this.data.editor && !this.data.saving) this.setData({ 'editor.isActive': event.detail.value, 'editor.endAppointments': false })
  },
  setEndAppointments(event: Toggle) {
    if (this.data.editor && !this.data.saving) this.setData({ 'editor.endAppointments': event.detail.value })
  },
  chooseCapability(event: NumberPicker) { this.updateCapability(Number(event.detail.value)) },
  updateCapability(index: number) {
    const capability: CapabilityOption | undefined = this.catalog?.capabilityOptions?.[index]
    const scopes = capability?.scopeTypes.map(value => ({ value, label: scopeLabels[value] })) ?? []
    this.setData({ capabilityIndex: index, scopes, scopeIndex: 0 })
    this.updateGrantAction()
  },
  chooseScope(event: NumberPicker) {
    this.setData({ scopeIndex: Number(event.detail.value) })
    this.updateGrantAction()
  },
  updateGrantAction() {
    const { editor, scopes, scopeIndex, capabilityIndex, capabilityChoices } = this.data
    const code = capabilityChoices[capabilityIndex]?.code
    const scope = scopes[scopeIndex]?.value
    const existing = editor?.grants.find(grant => grant.capabilityCode === code)
    this.setData({ grantAction: existing ? '更新授权范围' : '添加授权', canSetGrant: Boolean(code && scope && existing?.scopeType !== scope) })
  },
  addGrant() {
    const { editor, scopes, scopeIndex, capabilityIndex, capabilityChoices } = this.data
    const code = capabilityChoices[capabilityIndex]?.code
    const scope = scopes[scopeIndex]?.value
    if (!editor || this.data.saving || !code || !scope || !this.data.canSetGrant) return
    const grants = [...editor.grants.filter(grant => grant.capabilityCode !== code), { capabilityCode: code, scopeType: scope }]
    this.setData({ 'editor.grants': grants })
    this.renderGrants(grants)
  },
  dropGrant(event: Tap) {
    if (!this.data.editor || this.data.saving) return
    const grants = this.data.editor.grants.filter((_grant, index) => index !== Number(event.currentTarget.dataset.index))
    this.setData({ 'editor.grants': grants })
    this.renderGrants(grants)
  },
  renderGrants(grants: PositionGrant[]) {
    const catalog: OrganizationCatalog | null = this.catalog
    const capabilities = new Map<string, CapabilityOption>(catalog?.capabilityOptions?.map(item => [item.code, item]) ?? [])
    this.setData({ grants: grants.map(grant => ({
      key: grant.capabilityCode + ':' + grant.scopeType,
      name: capabilities.get(grant.capabilityCode)?.name ?? grant.capabilityCode, scope: scopeLabels[grant.scopeType],
    })) })
    this.updateGrantAction()
  },
  async save() {
    const { editor, conflicted } = this.data
    if (!editor || !this.catalog || this.data.saving || conflicted) return
    this.setData({ saving: true, actionError: '' })
    try {
      const name = editor.name.trim()
      const sortOrder = Number(editor.sortOrder)
      if (!name) throw new Error('请输入名称')
      if (!/^-?\d+$/.test(editor.sortOrder) || Math.abs(sortOrder) > 100000) throw new Error('排序请输入 -100000 到 100000 的整数')
      const common = { name, sortOrder, description: editor.description.trim(), isActive: editor.isActive, expectedRevision: this.catalog.revision }
      let data: Record<string, unknown>
      if (editor.kind === 'departments') {
        data = { ...common, parentId: editor.parent || null }
      } else {
        if (!editor.parent) throw new Error('请选择职务所属部门')
        if (editor.key && !editor.isActive && editor.openAppointmentCount && !editor.endAppointments) {
          throw new Error('请明确选择同时结束现有任职记录')
        }
        data = { ...common, departmentId: editor.parent, grants: editor.grants,
          ...(editor.key && !editor.isActive && editor.endAppointments ? { endAppointments: true } : {}) }
      }
      const path = endpoint + '/' + editor.kind + (editor.key ? '/' + encodeURIComponent(editor.key) : '')
      const result = await api<OrganizationCatalog>(path, { method: editor.key ? 'PATCH' : 'POST', data })
      if (!this.active) return
      if (editor.endAppointments) this.holders[editor.key] = []
      this.install(result)
      feedback('队伍架构已保存')
    } catch (error) {
      if (this.active) this.setData({ actionError: messageOf(error), conflicted: error instanceof ApiError && error.status === 409 })
    } finally {
      if (this.active) this.setData({ saving: false })
    }
  },
})
