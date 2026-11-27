import type { AttendanceCounts, AttendanceRecord } from './types'

const labels = { present: '出勤', leave: '请假', absent: '未出勤' } as const
const categories = ['present', 'leave', 'absent'] as const

export function attendanceChart(counts: AttendanceCounts, records: AttendanceRecord[]) {
  function share(count: number) { return counts.recorded ? count / counts.recorded * 100 : 0 }
  const distribution = categories.map(key => ({
    key, label: labels[key], count: counts[key], share: share(counts[key]),
    percentage: counts.recorded ? Number(share(counts[key]).toFixed(1)) + '%' : '—',
  }))
  const stops = {
    present: share(counts.present), leave: share(counts.present + counts.leave),
    absent: share(counts.present + counts.leave + counts.absent),
  }

  const byMonth = new Map<string, { training: number; task: number }>()
  for (const record of records) {
    const key = record.sessionDate.slice(0, 7)
    if (!/^\d{4}-\d{2}$/.test(key)) continue
    const row = byMonth.get(key) ?? { training: 0, task: 0 }
    if (record.sessionType === 'TRAINING') row.training += 1
    else if (record.sessionType === 'TASK') row.task += 1
    byMonth.set(key, row)
  }
  const max = Math.max(1, ...[...byMonth.values()].map(row => row.training + row.task))
  const months = [...byMonth].sort(([left], [right]) => left.localeCompare(right)).map(([key, row]) => {
    const total = row.training + row.task
    const month = Number(key.slice(5))
    return {
      ...row, key, total, label: month + '月', year: key.slice(0, 4),
      fullLabel: key.slice(0, 4) + '年' + month + '月', height: total / max * 100,
      trainingShare: total ? row.training / total * 100 : 0,
    }
  })
  return { distribution, stops, months }
}
