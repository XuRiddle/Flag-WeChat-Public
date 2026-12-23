import { dateLabel } from './format'
import { shiftDays, weekdayFor, weekdays } from './schedule'
import type { TaskSize } from './types'

export type TrainingPeriod = 'WEEKDAY' | 'WEEKEND' | 'SPECIAL'
export const trainingMemberCategories = ['RESERVE', 'FORMAL'] as const
export type TrainingMemberCategory = typeof trainingMemberCategories[number]
export const trainingMemberCategoryLabels: Record<TrainingMemberCategory, string> = { RESERVE: '预备役', FORMAL: '正式役' }
export interface Semester { id: string; name: string; startsOn: string; endsOn: string }
export interface TrainingScheduleDefaults {
  smallTime: string; largeTime: string; location: string; weekdays: number[]
  smallDurationMinutes?: number; largeDurationMinutes?: number; largeWeekdays?: number[]
}
export interface TrainingDefaults extends TrainingScheduleDefaults {
  enabledPeriods: TrainingPeriod[]
  byMemberCategory?: Partial<Record<TrainingMemberCategory, TrainingScheduleDefaults>>
}
interface NamedScope { id: string; name: string }
export interface SchedulingContext {
  semester: Semester | null; defaults: TrainingDefaults | null; squadrons: NamedScope[]; groups: NamedScope[]
  taskExceptions?: Partial<Record<TaskSize, number>>
}

// The original public API rejects extra fields in training defaults.
export function hasDetailedSchedule(defaults: TrainingDefaults) {
  return defaults.smallDurationMinutes !== undefined || defaults.largeDurationMinutes !== undefined
    || defaults.largeWeekdays !== undefined || defaults.byMemberCategory !== undefined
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

export function suggestedEndTime(time: string, period: TrainingPeriod | '' = '', schedule?: TrainingScheduleDefaults) {
  const duration = period === 'WEEKEND' ? schedule?.largeDurationMinutes ?? 180
    : period === 'WEEKDAY' ? schedule?.smallDurationMinutes ?? 60 : 60
  if (!timeIsValid(time) || !Number.isInteger(duration) || duration < 1) return ''
  const [hour, minute] = time.split(':').map(Number)
  const end = hour * 60 + minute + duration
  return end < 1440 ? String(Math.floor(end / 60)).padStart(2, '0') + ':' + String(end % 60).padStart(2, '0') : ''
}

export function defaultTrainingPeriod(schedule: TrainingScheduleDefaults, weekday: number) {
  return (schedule.largeWeekdays ?? [6, 0]).includes(weekday) ? 'WEEKEND' : 'WEEKDAY'
}

export function trainingScheduleFor(defaults: TrainingDefaults, category: TrainingMemberCategory | null) {
  return (category && defaults.byMemberCategory?.[category]) || defaults
}

export function beginningTime(period: TrainingPeriod | '', defaults: TrainingScheduleDefaults) {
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

export function initialPlans(defaults: TrainingScheduleDefaults, choices: Choice[], specialOnly = false): WeekdayPlan[] {
  return weekdays.map(({ value, label }) => {
    const preferred = specialOnly ? 'SPECIAL' : defaultTrainingPeriod(defaults, value)
    const period = choices.some(item => item.value === preferred) ? preferred : ''
    const scheduledTime = beginningTime(period, defaults)
    return {
      weekday: value, label, selected: defaults.weekdays.includes(value), period,
      periodIndex: Math.max(0, choices.findIndex(item => item.value === period)),
      scheduledTime, endTime: suggestedEndTime(scheduledTime, period, defaults),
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
