import { api, hasSessionToken, requireUser } from '../../lib/api'
import { currentSkin } from '../../lib/skin'
import { canReadMembers, canReadReports } from '../../lib/management-access'
import { chinaDate, dateLabel, trainingCard, userLabel } from '../../lib/format'
import { attendanceAccess } from '../../lib/schedule'
import type { Dashboard, InboxCounts, VisitorOverview } from '../../lib/types'
import { messageOf } from '../../lib/ui'
import { selectSnowmanSlot } from '../../lib/christmas-decor'

const shortcuts = [
  {
    "id": "training",
    "title": "日程中心",
    "desc": "查看近期场次",
    "url": "/pages/training/index",
    "openType": "switchTab",
    "icon": "training"
  },
  {
    "id": "leave",
    "title": "训练请假",
    "desc": "申请与进度",
    "url": "/pages/leave/index",
    "openType": "navigate",
    "icon": "leave"
  },
  {
    "id": "assets",
    "title": "物资借还",
    "desc": "库存与借用",
    "url": "/pages/assets/index",
    "openType": "switchTab",
    "icon": "assets"
  },
  {
    "id": "attendance",
    "title": "个人考勤",
    "desc": "本学期记录",
    "url": "/pages/attendance/index",
    "openType": "navigate",
    "icon": "attendance"
  }
]

Page({
  data: {
    showHome: hasSessionToken(), loading: true, error: '', ready: false, busy: false, observer: false, pageVisible: false,
    snowman: null as ReturnType<typeof selectSnowmanSlot<'next' | 'shortcuts'>> | null,
    displayName: '', role: '', date: '', semester: '', unread: 0, pending: 0,
    attendance: 0, activeLoans: 0, memberCount: 0, next: null as ReturnType<typeof trainingCard> | null,
    skin: currentSkin(), shortcuts, canPublish: false, canReadAttendance: false, canReadScores: false, canManageRoster: false,
  },

  onLoad() { this.setData({ snowman: selectSnowmanSlot(['next', 'shortcuts']) }) },
  onShow() {
    const showHome = hasSessionToken()
    this.setData({ showHome, skin: currentSkin(), pageVisible: showHome })
    return this.load()
  },
  onHide() { this.setData({ pageVisible: false }) },
  async onPullDownRefresh() { try { await this.load() } finally { wx.stopPullDownRefresh() } },

  async load() {
    if (this.data.busy) return
    this.setData({ loading: !this.data.ready, busy: true, error: '' })
    try {
      const user = await requireUser()
      if (!user) return
      const { read, write } = attendanceAccess(user)
      const identity = {
        displayName: user.displayName, role: userLabel(user), date: dateLabel(chinaDate()), ready: true,
        canReadAttendance: read, canPublish: write, canReadScores: canReadReports(user), canManageRoster: canReadMembers(user),
      }
      if (user.role === 'observer') {
        const data = await api<VisitorOverview>('/visiting')
        const next = data.trainings.filter(item => item.sessionDate >= chinaDate() && ['PLANNED', 'OPEN'].includes(item.status ?? ''))
          .sort((left, right) => (left.sessionDate + (left.scheduledTime ?? '99:99')).localeCompare(right.sessionDate + (right.scheduledTime ?? '99:99')))[0]
        this.setData({
          ...identity, observer: true, semester: data.semester?.name ?? '未设置学期',
          next: next ? trainingCard(next) : null, memberCount: data.members.length,
        })
      } else {
        const [dashboard, inbox] = await Promise.allSettled([api<Dashboard>('/dashboard'), api<InboxCounts>('/inbox/summary')])
        if (dashboard.status === 'rejected') throw dashboard.reason
        const data = dashboard.value
        const next = data.nextTraining
        this.setData({
          ...identity, observer: false, semester: data.semester,
          unread: inbox.status === 'fulfilled' ? inbox.value.unread : 0,
          pending: data.pendingApprovals + data.pendingAssetApprovals,
          attendance: data.attendance.present, activeLoans: data.activeLoans,
          next: next ? trainingCard({
            id: '', sessionDate: next.date, scheduledTime: next.time,
            name: next.label, location: next.location, targetGroupName: next.targetGroupName,
          }) : null,
        })
      }
    } catch (error) {
      this.setData({ error: messageOf(error) })
    } finally {
      this.setData({ loading: false, busy: false })
    }
  },
})
