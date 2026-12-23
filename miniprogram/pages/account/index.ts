import { logout, requireUser } from '../../lib/api'
import { userLabel } from '../../lib/format'
import { canReadMembers, canOpenDeveloperCenter, teamManagementLabel } from '../../lib/management-access'
import type { User } from '../../lib/types'
import { confirmAction, messageOf, type Tap } from '../../lib/ui'
import { currentSkin, currentMode, modeOptions, skinOptions, selectSkin, selectMode } from '../../lib/skin'

Page({
  data: {
    busy: false, loading: true, error: '', user: null as User | null, identity: '',
    canReadTeam: false, canManageRoster: false, teamManagement: '', developerCenter: false,
    skin: currentSkin(), skinOptions, modeOptions, mode: currentMode(),
  },

  onShow() {
    this.setData({ skin: currentSkin(), mode: currentMode() })
    return this.load()
  },
  async onPullDownRefresh() { try { await this.load() } finally { wx.stopPullDownRefresh() } },

  async load() {
    if (this.data.busy) return
    this.setData({ busy: true, loading: !this.data.user, error: '' })
    try {
      const user = await requireUser()
      if (user) this.setData({
        user, identity: userLabel(user), canManageRoster: canReadMembers(user),
        developerCenter: canOpenDeveloperCenter(user), teamManagement: teamManagementLabel(user),
        canReadTeam: user.role === 'observer' || user.capabilities.some(code => /^organization\.structure\.(?:read|manage)$/.test(code)),
      })
    } catch (error) {
      this.setData({ error: messageOf(error) })
    } finally {
      this.setData({ busy: false, loading: false })
    }
  },

  chooseSkin(event: WechatMiniprogram.CustomEvent<{ value: string }>) {
    if (selectSkin(event.detail.value)) this.setData({ skin: currentSkin() })
  },
  chooseMode(event: Tap) {
    if (selectMode(event.currentTarget.dataset.mode)) this.setData({ mode: currentMode() })
  },

  async signOut() {
    if (await confirmAction('退出登录', '下次使用时需要重新输入队员账号和密码。')) logout()
  },
})
