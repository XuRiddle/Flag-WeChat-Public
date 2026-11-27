import { api, requireUser } from '../../lib/api'
import { choice, fieldChanges, formSections, profileFields, updateField, type FieldSection } from '../../lib/profile-fields'
import { feedback, messageOf, type Input, type NumberPicker } from '../../lib/ui'

interface Profile {
  displayName: string; username: string; studentNo: string | null; gradeLabel: string | null
  college: string | null; collegeRevision: number; colleges: string[]
  [key: string]: unknown
}

Page({
  data: {
    loading: true, saving: false, error: '', actionError: '', dirty: false,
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
      this.setData({ profile: { displayName, username, studentNo, gradeLabel, collegeRevision }, sections, dirty: false })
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
    if (option && (key !== 'college' || option.value)) this.update(key, option.value)
  },

  update(key: string, value: string) {
    if (this.data.saving) return
    const sections = updateField(this.data.sections, key, value)
    const dirty = sections.some(section => section.items.some(item => item.value.trim() !== item.original))
    this.setData({ sections, dirty, actionError: '' })
  },

  async submit() {
    if (this.data.saving || !this.data.dirty || !this.data.profile) return
    let data: Record<string, unknown>
    try {
      data = fieldChanges(this.data.sections)
    } catch (error) {
      this.setData({ actionError: messageOf(error) })
      return
    }
    if ('college' in data) data.expectedRevision = this.data.profile.collegeRevision
    this.setData({ saving: true, actionError: '' })
    try {
      const result = await api<{ message: string }>('/profile', { method: 'PATCH', data })
      feedback(result.message)
      await this.load()
    } catch (error) {
      this.setData({ actionError: messageOf(error) })
    } finally {
      this.setData({ saving: false })
    }
  },
})
