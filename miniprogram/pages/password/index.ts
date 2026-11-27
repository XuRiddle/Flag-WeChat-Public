import { changePassword, logout, requireUser } from '../../lib/api'
import { messageOf, type Input } from '../../lib/ui'

Page({
  data: { ready: false, loading: true, required: false, current: '', next: '', confirm: '', saving: false, error: '' },

  onLoad() { return this.load() },

  async load() {
    this.setData({ loading: true, error: '' })
    try {
      const user = await requireUser({ passwordPage: true })
      if (user) this.setData({ ready: true, required: Boolean(user.mustChangePassword) })
    } catch (error) {
      this.setData({ error: messageOf(error) })
    } finally {
      this.setData({ loading: false })
    }
  },

  input(event: Input) {
    const field = event.currentTarget.dataset.field
    if (field === 'current' || field === 'next' || field === 'confirm') {
      this.setData({ [field]: event.detail.value, error: '' })
    }
  },

  async submit() {
    const { current, next, confirm, saving } = this.data
    if (saving) return
    if (current.length < 6 || next.length < 8 || next !== confirm) {
      this.setData({ error: next !== confirm ? '两次输入的新密码不一致' : '请填写当前密码和至少 8 位的新密码' })
      return
    }
    this.setData({ saving: true, error: '' })
    try {
      await changePassword(current, next)
      this.setData({ current: '', next: '', confirm: '' })
    } catch (error) {
      this.setData({ error: messageOf(error) })
    } finally {
      this.setData({ saving: false })
    }
  },

  logout() { logout() },
})
