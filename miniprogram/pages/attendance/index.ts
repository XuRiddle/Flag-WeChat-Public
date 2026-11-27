import { api, requireUser } from '../../lib/api'
import { attendanceChart } from '../../lib/attendance-chart'
import { chinaDate, dateLabel, statusInfo, trainingLabel } from '../../lib/format'
import { compareSchedule, scheduleCard, type ScheduleCard } from '../../lib/schedule'
import type { AttendanceCounts, AttendanceRecord, PersonalAttendance } from '../../lib/types'
import { messageOf, type Tap } from '../../lib/ui'

type Row = AttendanceRecord & ReturnType<typeof statusInfo> & { date: string; kind: string }

Page({
  data: {
    chart: null as ReturnType<typeof attendanceChart> | null, monthKey: '', monthDetail: '',
    busy: false, loading: true, error: '', semester: '', filter: 'all',
    counts: null as AttendanceCounts | null, records: [] as Row[], visible: [] as Row[], tasks: [] as ScheduleCard[],
  },

  onShow() { return this.load() },
  async onPullDownRefresh() { try { await this.load() } finally { wx.stopPullDownRefresh() } },

  async load() {
    if (this.data.busy) return
    this.setData({ busy: true, loading: !this.data.counts, error: '' })
    try {
      if (!await requireUser({ memberOnly: true })) return
      const result = await api<PersonalAttendance & { semester: { name: string } | null }>('/attendance/mine')
      const records = result.records.map(item => ({
        ...item, ...statusInfo(item.status), date: dateLabel(item.sessionDate), kind: trainingLabel(item.sessionType, item.trainingPeriod, item.taskSize),
      }))
      const tasks = result.tasks.filter(task => task.sessionDate >= chinaDate() && ['PLANNED', 'OPEN'].includes(task.status ?? ''))
        .sort(compareSchedule).map(task => scheduleCard({ ...task, sessionType: 'TASK' }))
      const chart = attendanceChart(result.counts, records)
      this.setData({ chart, counts: result.counts, records, tasks, semester: result.semester?.name ?? '未设置学期' })
      this.filterRecords(this.data.filter, this.data.monthKey)
    } catch (error) {
      this.setData({ error: messageOf(error) })
    } finally {
      this.setData({ busy: false, loading: false })
    }
  },

  chooseFilter(event: Tap) { this.filterRecords(event.currentTarget.dataset.filter, this.data.monthKey) },
  chooseMonth(event: Tap) { this.filterRecords(this.data.filter, event.currentTarget.dataset.month ?? '') },
  filterRecords(filter: string, month: string) {
    const selected = this.data.chart?.months.find(item => item.key === month)
    const monthDetail = selected ? selected.fullLabel + ' · 训练 ' + selected.training + ' 场 · 任务 ' + selected.task + ' 场' : ''
    this.setData({
      filter, monthDetail, monthKey: selected?.key ?? '',
      visible: this.data.records.filter(item => (filter === 'all' || item.sessionType === filter)
        && (!selected || item.sessionDate.slice(0, 7) === selected.key)),
    })
  },
})
