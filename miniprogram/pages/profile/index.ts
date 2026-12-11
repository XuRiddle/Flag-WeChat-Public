import { api, ApiError, requireUser } from '../../lib/api'
import { choice, fieldChanges, formSections, profileFields, updateField, type FieldSection } from '../../lib/profile-fields'
import { feedback, messageOf, type Input, type NumberPicker, type Tap } from '../../lib/ui'

interface Profile {
  displayName: string; username: string; studentNo: string | null; gradeLabel: string | null
  college: string | null; collegeRevision: number; colleges: string[]
  [key: string]: unknown
}

const immediate = new Set(['phone', 'email', 'college'])
type SaveTarget = 'profile' | 'phone' | 'email' | 'college'

function pendingFields(sections: FieldSection[]) {
  const dirty = sections.flatMap(section => section.items).filter(item => item.value.trim() !== item.original).map(item => item.key)
  return { dirty: dirty.some(key => !immediate.has(key)), contactDirty: { phone: dirty.includes('phone'), email: dirty.includes('email') } }
}

Page({
  data: {
    loading: true, saving: '', error: '', actionError: '', actionErrorTarget: '' as SaveTarget | '',
    dirty: false, contactDirty: { phone: false, email: false }, collegeNeedsRefresh: false,
    profile: null as Pick<Profile, 'displayName' | 'username' | 'studentNo' | 'gradeLabel' | 'collegeRevision'> | null,
    sections: [] as FieldSection[],
  },

  onLoad() { return this.load() },

  async load() {
    this.setData({ loading: true, error: '' })
    try {
      if (!await requireUser()) return
      const result = await api<Profile>('/profile')
      const { displayName, username, studentNo, gradeLabel, collegeRevision } = result
      const sections = formSections(profileFields, result, ['', ...result.colleges].map(value => choice(value, value || '请选择书院')))
      this.setData({ profile: { displayName, username, studentNo, gradeLabel, collegeRevision }, sections, collegeNeedsRefresh: false, ...pendingFields(sections) })
    } catch (error) {
      this.setData({ error: messageOf(error) })
    } finally {
      this.setData({ loading: false })
    }
  },

  changeText(event: Input) { this.update(event.currentTarget.dataset.key, event.detail.value) },

  changeChoice(event: NumberPicker) {
    const key = event.currentTarget.dataset.key
    const field = this.data.sections.flatMap(section => section.items).find(item => item.key === key)
    const option = field?.choices?.[Number(event.detail.value)]
    if (!option || this.data.saving || key === 'college' && (!option.value || this.data.collegeNeedsRefresh)) return
    this.update(key, option.value)
    if (key === 'college') return this.save('college')
  },

  update(key: string, value: string) {
    if (this.data.saving) return
    const sections = updateField(this.data.sections, key, value)
    this.setData({ sections, ...pendingFields(sections), actionError: '' })
  },

  submit() { return this.save('profile') },
  saveContact(event: Tap) {
    const field = event.currentTarget.dataset.key
    if (field === 'phone' || field === 'email') return this.save(field)
  },

  async syncCollege() {
    const updated = await api<Profile>('/profile')
    const sections = updateField(this.data.sections, 'college', updated.college ?? '').map(section => ({
      ...section, items: section.items.map(item => item.key === 'college' ? { ...item, original: item.value } : item),
    }))
    this.setData({ sections, 'profile.collegeRevision': updated.collegeRevision, collegeNeedsRefresh: false, ...pendingFields(sections) })
  },
  async refreshCollege() {
    if (this.data.saving || !this.data.profile) return
    this.setData({ saving: 'college', actionError: '' })
    try { await this.syncCollege() }
    catch (error) { this.setData({ actionError: messageOf(error), actionErrorTarget: 'college' }) }
    finally { this.setData({ saving: '' }) }
  },
  async save(kind: SaveTarget) {
    if (this.data.saving || !this.data.profile || kind === 'college' && this.data.collegeNeedsRefresh) return
    let data: Record<string, unknown>
    const matches = (key: string) => kind === 'profile' ? !immediate.has(key) : key === kind
    try {
      data = fieldChanges(this.data.sections.map(section => ({ ...section, items: section.items.filter(item => matches(item.key)) })))
    } catch (error) {
      this.setData({ actionError: messageOf(error), actionErrorTarget: kind })
      return
    }
    if (!Object.keys(data).length) return
    if (kind === 'college') data.expectedRevision = this.data.profile.collegeRevision
    this.setData({ saving: kind, actionError: '' })
    let saved = false
    try {
      const result = await api<{ message: string }>('/profile', { method: 'PATCH', data })
      saved = true
      feedback(result.message)
      if (kind === 'college') await this.syncCollege()
      else {
        const sections = this.data.sections.map(section => ({
          ...section, items: section.items.map(item => !matches(item.key) ? item : { ...item, original: item.value.trim() }),
        }))
        this.setData({ sections, ...pendingFields(sections) })
      }
    } catch (error) {
      if (kind === 'college') {
        const college = this.data.sections.flatMap(section => section.items).find(item => item.key === 'college')
        const sections = !saved && college ? updateField(this.data.sections, 'college', college.original) : this.data.sections
        this.setData({ sections, ...pendingFields(sections), collegeNeedsRefresh: saved || error instanceof ApiError && error.status === 409,
          actionErrorTarget: kind,
          actionError: saved ? '书院已保存，暂时无法读取最新资料。请重新读取书院后再修改。' : messageOf(error) })
      } else this.setData({ actionError: messageOf(error), actionErrorTarget: kind })
    } finally {
      this.setData({ saving: '' })
    }
  },
})
