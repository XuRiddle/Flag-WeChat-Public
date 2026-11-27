import { logout, requireUser } from '../../lib/api'
import { userLabel } from '../../lib/format'
import { canManageMembers, canReadReports } from '../../lib/management-access'
import type { User } from '../../lib/types'
import { confirmAction, feedback, messageOf } from '../../lib/ui'
import { applyNativeSkin, currentSkin, selectSkin, skinOptions } from '../../lib/skin'

Page({
  data: { busy: false, loading: true, error: '', user: null as User | null, identity: '', canReadTeam: false, canReadScores: false, canManageRoster: false, skin: currentSkin(), skinOptions },

  onShow() {
    this.setData({ skin: currentSkin() })
    return this.load()
  },
  async onPullDownRefresh() { try { await this.load() } finally { wx.stopPullDownRefresh() } },

  async load() {
    if (this.data.busy) return
    this.setData({ busy: true, loading: !this.data.user, error: '' })
    try {
      const user = await requireUser()
      if (user) this.setData({
        user, identity: userLabel(user), canReadScores: canReadReports(user), canManageRoster: canManageMembers(user),
        canReadTeam: user.role === 'observer' || user.capabilities.some(code => /^organization\.structure\.(?:read|manage)$/.test(code)),
      })
    } catch (error) {
      this.setData({ error: messageOf(error) })
    } finally {
      this.setData({ busy: false, loading: false })
    }
  },

  chooseSkin(event: WechatMiniprogram.CustomEvent<{ value: string }>) {
    try {
      if (selectSkin(event.detail.value)) {
        this.setData({ skin: currentSkin() })
        applyNativeSkin()
      }
    } catch {
      feedback('皮肤保存失败，请重试')
    }
  },

  async signOut() {
    if (await confirmAction('退出登录', '下次使用时需要重新输入队员账号和密码。')) logout()
  },
})
