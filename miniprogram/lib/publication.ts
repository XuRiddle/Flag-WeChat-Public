import { dateLabel } from './format'
import { shiftDays, weekdayFor, weekdays } from './schedule'
import type { TaskSize } from './types'

export type TrainingPeriod = 'WEEKDAY' | 'WEEKEND' | 'SPECIAL'
export interface Semester { id: string; name: string; startsOn: string; endsOn: string }
export interface TrainingDefaults {
  smallTime: string; largeTime: string; location: string; weekdays: number[]; enabledPeriods: TrainingPeriod[]
}
interface NamedScope { id: string; name: string }
export interface SchedulingContext {
  semester: Semester | null; defaults: TrainingDefaults | null; squadrons: NamedScope[]; groups: NamedScope[]
}
export interface Candidate {
  id: string; displayName: string; username: string; memberType: string; orgUnit: string | null; squadronName: string | null
}
export interface Choice { value: TrainingPeriod | ''; label: string }
export interface WeekdayPlan {
  weekday: number; label: string; selected: boolean; period: TrainingPeriod | ''
  periodIndex: number; scheduledTime: string; endTime: string
}
interface PreviewMember { id: string; displayName: string; selected: boolean; reason?: string }
interface PreviewRoster {
  selectedCount: number; excludedCount: number; transferCount: number; transferLeaveCount: number
  messages: string[]; members: PreviewMember[]
}
export interface PublicationPreview {
  createCount: number; skippedCount: number; policyVersion: string; priorityRevision?: string; audienceRevision?: string
  items: Array<{
    sessionDate: string; trainingPeriod: string; scheduledTime: string; endTime?: string | null
    conflict: boolean; existingNames: string[]; roster?: PreviewRoster
  }>
}

export const periodLabels = { WEEKDAY: '小训练', WEEKEND: '大训练', SPECIAL: '特殊训练' } as const

export function timeIsValid(time: string) { return /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time) }

export function timeRangeIsValid(time: string, endTime: string, optionalEnd = false) {
  return timeIsValid(time) && ((optionalEnd && !endTime) || (timeIsValid(endTime) && endTime > time))
}

export function suggestedEndTime(time: string) {
  if (!timeIsValid(time) || time >= '23:00') return ''
  return String(Number(time.slice(0, 2)) + 1).padStart(2, '0') + time.slice(2)
}

export function beginningTime(period: TrainingPeriod | '', defaults: TrainingDefaults) {
  return period === 'WEEKDAY' ? defaults.smallTime : period === 'WEEKEND' ? defaults.largeTime : ''
}

export function clampDate(date: string, semester: Semester) {
  return date < semester.startsOn ? semester.startsOn : date > semester.endsOn ? semester.endsOn : date
}

export function initialBatchRange(today: string, semester: Semester) {
  const startDate = clampDate(today, semester)
  return { startDate, endDate: clampDate(shiftDays(startDate, (7 - weekdayFor(startDate)) % 7), semester) }
}

export function recommendTaskDate(size: TaskSize, today: string, semester: Semester) {
  const tomorrow = shiftDays(today, 1)
  const first = tomorrow < semester.startsOn ? semester.startsOn : tomorrow
  for (let offset = 0; offset < 7; offset++) {
    const date = shiftDays(first, offset)
    if (date > semester.endsOn) break
    const day = weekdayFor(date)
    if (size === 'LARGE' ? day === 1 : day >= 2 && day <= 5) return date
  }
  return ''
}

export function periodChoices(defaults: TrainingDefaults, specialOnly: boolean): Choice[] {
  const enabled = defaults.enabledPeriods.filter(value => !specialOnly || value === 'SPECIAL')
  return [{ value: '', label: '选择训练类型' }, ...enabled.map(value => ({ value, label: periodLabels[value] }))]
}

export function initialPlans(defaults: TrainingDefaults, choices: Choice[]): WeekdayPlan[] {
  return weekdays.map(({ value, label }) => {
    const preferred = value === 0 || value === 6 ? 'WEEKEND' : 'WEEKDAY'
    const period = choices.some(item => item.value === preferred) ? preferred : ''
    const scheduledTime = beginningTime(period, defaults)
    return {
      weekday: value, label, selected: defaults.weekdays.includes(value), period,
      periodIndex: Math.max(0, choices.findIndex(item => item.value === period)),
      scheduledTime, endTime: suggestedEndTime(scheduledTime),
    }
  })
}

export function previewRow(item: PublicationPreview['items'][number], index: number) {
  const roster = item.roster
  return {
    id: String(index), date: dateLabel(item.sessionDate),
    time: [item.scheduledTime, item.endTime].filter(Boolean).join('–'),
    kind: item.trainingPeriod === 'TASK' ? '任务' : periodLabels[item.trainingPeriod as TrainingPeriod] ?? '训练',
    conflict: item.conflict, existing: item.existingNames.join('、'),
    selectedCount: roster?.selectedCount ?? 0, excludedCount: roster?.excludedCount ?? 0,
    transfers: roster?.transferCount ?? 0, transferLeaves: roster?.transferLeaveCount ?? 0,
    messages: roster?.messages.join('。') ?? '', hasRoster: Boolean(roster?.members.length),
  }
}
