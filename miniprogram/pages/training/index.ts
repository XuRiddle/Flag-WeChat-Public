import { api, requireUser } from '../../lib/api'
import { canReadSchedule, chinaDate } from '../../lib/format'
import { attendanceAccess, compareSchedule, dayHeading, isoDate, monthDay, scheduleCard, shiftDays, startOfWeek, takeScheduleDay, weekdays, type ScheduleCard } from '../../lib/schedule'
import type { Training, VisitorOverview } from '../../lib/types'
import { messageOf, type Input, type Tap } from '../../lib/ui'
import { selectSnowmanSlot } from '../../lib/christmas-decor'

interface Semester { name: string; status: string; startsOn: string; endsOn: string }
interface Day { date: string; label: string; day: number; count: number; today: boolean }
interface AgendaDay { date: string; label: string; sessions: ScheduleCard[] }

Page({
  data: {
    loading: true, ready: false, error: '', busy: false,
    snowman: null as ReturnType<typeof selectSnowmanSlot<'calendar' | 'filter'>> | null,
    observer: false, canFilterMine: false, managed: false, canReadAttendance: false,
    semester: null as Semester | null, canPublish: false,
    today: chinaDate(), from: startOfWeek(chinaDate()), selectedDay: '', weekLabel: '', canGoBack: true,
    kind: 'ALL', mine: false, days: [] as Day[], items: [] as ScheduleCard[], agenda: [] as AgendaDay[],
  },

  onLoad() { this.setData({ snowman: selectSnowmanSlot(['calendar', 'filter']) }) },
  onShow() {
    const selectedDay = takeScheduleDay()
    if (selectedDay) this.setData({ from: startOfWeek(selectedDay), selectedDay, kind: 'ALL', mine: false })
    return this.load()
  },
  async onPullDownRefresh() { try { await this.load() } finally { wx.stopPullDownRefresh() } },

  async load() {
    if (this.data.busy) return
    this.setData({ busy: true, loading: true, error: '', today: chinaDate() })
    const from = this.data.from
    try {
      const user = await requireUser()
      if (!user) return
      const { read, write } = attendanceAccess(user)
      const observer = user.role === 'observer'
      const personal = !write && canReadSchedule(user)
      const to = shiftDays(from, 6)
      let rows: Training[] = []
      let semester: Semester | null = null
      if (observer) {
        rows = (await api<VisitorOverview>('/visiting')).trainings
      } else if (write) {
        const result = await api<{ sessions: Training[]; activeSemester: Semester | null }>('/calendar?from=' + from + '&to=' + to)
        rows = result.sessions
        semester = result.activeSemester
      } else if (personal) {
        rows = (await api<{ sessions: Training[] }>('/training-schedule')).sessions
      } else if (read) {
        rows = await api<Training[]>('/attendance/sessions')
      }
      if (from !== this.data.from) return
      this.setData({
        ready: true, observer, canFilterMine: personal, managed: write || (!personal && read), canReadAttendance: read, semester,
        mine: personal && this.data.mine,
        items: rows.filter(item => item.sessionDate >= from && item.sessionDate <= to).sort(compareSchedule).map(scheduleCard),
      })
      this.updateAgenda()
    } catch (error) {
      this.setData({ error: messageOf(error), items: [], agenda: [] })
      this.updateAgenda()
    } finally {
      this.setData({ loading: false, busy: false })
      if (from !== this.data.from) void this.load()
    }
  },

  moveWeek(event: Tap) {
    const delta = Number(event.currentTarget.dataset.delta)
    if (this.data.busy || (delta < 0 && !this.data.canGoBack) || ![-7, 7].includes(delta)) return
    this.setData({ from: shiftDays(this.data.from, delta), selectedDay: '' })
    return this.load()
  },

  jumpDay(event: Input) {
    const value = isoDate(event.detail.value)
    if (!value || this.data.busy) return
    this.setData({ from: startOfWeek(value), selectedDay: value })
    return this.load()
  },

  selectDay(event: Tap) {
    const day = isoDate(event.currentTarget.dataset.day)
    if (!day || this.data.busy) return
    this.setData({ selectedDay: this.data.selectedDay === day ? '' : day })
    this.updateAgenda()
  },

  changeKind(event: Tap) {
    this.setData({ kind: event.currentTarget.dataset.kind })
    this.updateAgenda()
  },

  toggleMine(event: WechatMiniprogram.CustomEvent<{ value: boolean }>) {
    this.setData({ mine: event.detail.value })
    this.updateAgenda()
  },

  updateAgenda() {
    const { from, items, kind, mine, selectedDay, today, semester, canFilterMine } = this.data
    const grouped = new Map<string, ScheduleCard[]>()
    for (const session of items) {
      if ((kind !== 'ALL' && session.kind !== kind) || (mine && !session.isParticipant)) continue
      const group = grouped.get(session.sessionDate) ?? []
      group.push(session)
      grouped.set(session.sessionDate, group)
    }
    const days = weekdays.map((item, index) => {
      const date = shiftDays(from, index)
      return { date, label: item.label, day: Number(date.slice(8)), count: grouped.get(date)?.length ?? 0, today: date === today }
    })
    const agenda = days.filter(item => item.count && (!selectedDay || selectedDay === item.date))
      .map(item => ({ date: item.date, label: dayHeading(item.date), sessions: grouped.get(item.date) ?? [] }))
    const canPublish = semester?.status === 'ACTIVE'
      && (!selectedDay || (selectedDay >= semester.startsOn && selectedDay <= semester.endsOn))
    this.setData({
      days, agenda, canPublish, canGoBack: !canFilterMine || from > startOfWeek(today),
      weekLabel: monthDay(from) + ' – ' + monthDay(shiftDays(from, 6)),
    })
  },
})
