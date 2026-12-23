import { api, ApiError, requireUser } from '../../lib/api'
import { dateLabel } from '../../lib/format'
import { attendanceAccess } from '../../lib/schedule'
import { reviewRoster, rosterChanges, rosterPath, validateSelection, type RosterPreview, type SessionRoster } from '../../lib/task-roster'
import type { SessionType } from '../../lib/types'
import { confirmAction, feedback, messageOf, routeParam } from '../../lib/ui'

function rosterError(error: unknown) {
  return error instanceof ApiError && error.status === 404
    ? '找不到场次或小程序服务尚未更新，请返回核对场次，或联系管理员检查网关。' : messageOf(error)
}

Page({
  data: {
    id: '', kind: 'TASK' as SessionType, label: '任务', day: '', busy: '', error: '', roster: null as SessionRoster | null,
    selected: [] as string[], addedCount: 0, removedCount: 0, changed: false, canPreview: false,
    preview: null as ReturnType<typeof reviewRoster> | null, saved: false,
  },
  disposed: false,

  onLoad(query) {
    // Links from the original task editor have no kind parameter.
    const kind = query.kind ?? 'TASK'
    if (kind !== 'TRAINING' && kind !== 'TASK') {
      this.setData({ error: '场次类型无效' })
      return
    }
    const label = kind === 'TRAINING' ? '训练' : '任务'
    this.setData({ id: routeParam(query.id), kind, label })
    wx.setNavigationBarTitle({ title: '调整' + label + '人员' })
    return this.load()
  },
  onUnload() { this.disposed = true },

  async load() {
    const { id, kind, busy, changed, saved } = this.data
    if (busy || saved) return
    if (!id) { this.setData({ error: '场次链接无效' }); return }
    this.setData({ busy: 'load' })
    try {
      if (changed && !await confirmAction('重新读取名单', '尚未保存的人员调整会丢失，确定继续吗？')) return
      this.setData({ error: '', preview: null })
      const user = await requireUser({ memberOnly: true })
      if (!user || this.disposed) return
      if (!attendanceAccess(user).write) throw new Error('当前账号没有调整场次人员的权限')
      const roster = await api<SessionRoster>(rosterPath(id, kind))
      if (this.disposed) return
      if (!Array.isArray(roster?.members) || !Array.isArray(roster.participantIds)) throw new Error('未能读取场次名单，请确认服务版本')
      validateSelection(roster, roster.participantIds)
      this.setData({ roster, day: roster.sessionDate ? dateLabel(roster.sessionDate) : '',
        selected: roster.participantIds, addedCount: 0, removedCount: 0, changed: false, canPreview: false })
      if (changed) wx.disableAlertBeforeUnload?.()
    } catch (error) {
      if (!this.disposed) this.setData({ error: rosterError(error) })
    } finally {
      if (!this.disposed) this.setData({ busy: '' })
    }
  },

  chooseParticipants(event: WechatMiniprogram.CustomEvent<{ ids: string[] }>) {
    const { roster, changed, busy, preview, saved } = this.data
    if (!roster || busy || preview || saved) return
    const selected = event.detail.ids
    try {
      validateSelection(roster, selected)
      const changes = rosterChanges(roster.participantIds, selected)
      this.setData({ selected, addedCount: changes.added.length, removedCount: changes.removed.length,
        changed: changes.changed, canPreview: changes.canPreview, error: '' })
      if (changed !== changes.changed) {
        if (changes.changed) wx.enableAlertBeforeUnload?.({ message: '人员调整尚未保存，确定离开吗？' })
        else wx.disableAlertBeforeUnload?.()
      }
    } catch (error) {
      this.setData({ error: messageOf(error) })
    }
  },

  edit() {
    if (!this.data.busy) this.setData({ preview: null }, () => wx.pageScrollTo({ scrollTop: 0, duration: 0 }))
  },
  async cancel() {
    if (this.data.busy) return
    const { changed } = this.data
    if (changed) {
      this.setData({ busy: 'cancel' })
      const leave = await confirmAction('放弃人员调整', '退出后，本次尚未保存的名单修改会丢失。')
      if (this.disposed) return
      this.setData({ busy: '' })
      if (!leave) return
      wx.disableAlertBeforeUnload?.()
    }
    const fail = () => {
      if (changed) wx.enableAlertBeforeUnload?.({ message: '人员调整尚未保存，确定离开吗？' })
      feedback('暂时无法返回，请重试')
    }
    if (getCurrentPages().length > 1) wx.navigateBack({ fail })
    else wx.switchTab({ url: '/pages/training/index', fail })
  },

  async submit(event: WechatMiniprogram.BaseEvent) {
    const { roster, id, selected, busy, preview, canPreview, saved } = this.data
    const saving = event.currentTarget.dataset.action === 'save'
    if (!roster || busy || !canPreview || saved || saving !== Boolean(preview)) return
    const path = rosterPath(id, this.data.kind)
    // An older training can change membership without incrementing its session revision.
    const body = { expectedRevision: roster.revision, participantIds: selected,
      ...(roster.rosterRevision ? { expectedRosterRevision: roster.rosterRevision } : {}) }
    this.setData({ busy: saving ? 'save' : 'preview', error: '' })
    try {
      validateSelection(roster, selected)
      if (!preview) {
        const result = await api<RosterPreview>(path + '-preview', { method: 'POST', data: body })
        if (this.disposed) return
        this.setData({ preview: reviewRoster(roster, selected, result) }, () => wx.pageScrollTo({ scrollTop: 0, duration: 0 }))
        return
      }
      const result = await api<{ message: string }>(path, {
        method: 'PATCH', data: { ...body, impactRevision: preview.impactRevision },
      })
      if (this.disposed) return
      if (!result?.message) throw new Error('未收到保存确认，请重新读取名单核对结果')
      this.setData({ saved: true, changed: false, canPreview: false })
      wx.disableAlertBeforeUnload?.()
      this.getOpenerEventChannel()?.emit?.('saved')
      wx.navigateBack({
        success: () => feedback(result.message),
        fail: () => wx.redirectTo({ url: '/pages/session/index?id=' + id + '&view=managed' }),
      })
    } catch (error) {
      if (this.disposed) return
      this.setData({ preview: null, error: rosterError(error) }, () => wx.pageScrollTo({ scrollTop: 0, duration: 0 }))
    } finally {
      if (!this.disposed) this.setData({ busy: '' })
    }
  },
})
