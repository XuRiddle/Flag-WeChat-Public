import { login, takeLoginNotice } from '../../lib/api'
import { currentSkin } from '../../lib/skin'
import { messageOf, type Input } from '../../lib/ui'

Page({
  data: { skin: currentSkin(), username: '', password: '', saving: false, error: '' },

  onLoad() { this.setData({ error: takeLoginNotice() }) },
  onShow() { this.setData({ skin: currentSkin() }) },

  usernameInput(event: Input) { this.setData({ username: event.detail.value, error: '' }) },
  passwordInput(event: Input) { this.setData({ password: event.detail.value, error: '' }) },

  async submit() {
    if (this.data.saving) return
    const username = this.data.username.trim()
    const password = this.data.password
    if (username.length < 3 || password.length < 6) {
      this.setData({ error: '请输入完整的队员账号和密码' })
      return
    }
    this.setData({ saving: true, error: '' })
    try {
      await login(username, password)
      this.setData({ password: '' })
    } catch (error) {
      this.setData({ error: messageOf(error) })
    } finally {
      this.setData({ saving: false })
    }
  },
})
