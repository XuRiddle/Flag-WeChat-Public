import { dateLabel } from './format'
import { colleges } from './member-admin'
import { periodLabels, timeIsValid, type TrainingDefaults, type TrainingPeriod } from './publication'
import { weekdays } from './schedule'

export type SettingsTab = 'archives' | 'volunteer' | 'training' | 'protection'
export type PolicyTab = 'volunteer' | 'training'

export const policyPaths: Record<PolicyTab, string> = {
  volunteer: '/scoring/config',
  training: '/scoring/training-config',
}

export interface SemesterArchive {
  id: string
  name: string
  startsOn: string
  endsOn: string
  isActive: boolean
  baseHours: number
  status: 'DRAFT' | 'ACTIVE' | 'REVIEW' | 'CLOSED'
  memberCount: number
  sessionCount: number
  leaveCount: number
  scoreEventCount: number
  pendingLeaveCount: number
  pendingCancellationCount: number
  openSessionCount: number
  finalizedMemberCount: number
}
export type SemesterAction = 'activate' | 'start-review' | 'resume' | 'close'

const semesterStatuses: Record<SemesterArchive['status'], string> = {
  DRAFT: '待启用', ACTIVE: '进行中', REVIEW: '结算复核', CLOSED: '已封账',
}
export const semesterActions: Record<SemesterAction, { label: string; detail: string }> = {
  activate: { label: '启用学期', detail: '后续请假、考勤和计分将进入此学期。' },
  'start-review': { label: '进入结算复核', detail: '队员暂时无法提交新的请假，审批人员仍可处理遗留记录。' },
  resume: { label: '退出复核', detail: '恢复此学期的日常使用。' },
  close: { label: '完成封账', detail: '正式锁定最终志愿时长和本学期记录。封账后无法恢复编辑。' },
}
export function archiveRow(item: SemesterArchive) {
  const hasPending = Boolean(item.pendingLeaveCount || item.pendingCancellationCount || item.openSessionCount)
  return { ...item, statusLabel: semesterStatuses[item.status], hasPending, dates: dateLabel(item.startsOn) + ' 至 ' + dateLabel(item.endsOn) }
}

type SettingValue = string | boolean
type SettingsField = {
  key: string; label: string; type: 'number' | 'digit' | 'switch' | 'text' | 'time'
  value: SettingValue; optional?: boolean; min?: number; max?: number; decimals?: number
}
type FieldGroup = { label: string; fields: SettingsField[] }
type Penalty = { reserve: number; other: number }

interface VolunteerPolicy {
  baseScore: number; fullHours: number; decimals: number; capAtFullHours: boolean
  coefficients: Record<string, number>; fixedHours: { retained: boolean; retired: boolean }
  taskRewards: { LARGE: number; SMALL: number }
  colleges: Record<string, { fullHours: number | null; multiplier: number }>
  penalties: Record<string, Penalty>
  trainingDefaults: TrainingDefaults & { specialLeavePenalty: Penalty }
}
interface PolicyContext {
  semester: { id: string; name: string; status: string }
  version: string
}
export interface VolunteerResponse extends PolicyContext { config: VolunteerPolicy }
export interface TrainingResponse extends PolicyContext {
  defaults: VolunteerPolicy['trainingDefaults']
  penalties: { WEEKDAY_LEAVE: Penalty; WEEKEND_LEAVE: Penalty }
}
export interface PolicyForm extends PolicyContext {
  source: Record<string, unknown>
  groups: FieldGroup[]
  values: Record<string, SettingValue>
  dirty: boolean
}

const identities = {
  reserve_first: '预备役 · 第一学期', reserve_second: '预备役 · 第二学期', formal: '正式役', retained: '留队', retired: '已退队',
}
const penalties = {
  EXPLAINED_LATE: '说明后迟到', UNEXCUSED_LATE: '无故迟到', ABSENT: '旷训', EARLY_LEAVE: '早退',
  TASK_LATE: '任务迟到', TASK_MISSED_DUE_TO_LATE: '因迟到缺席任务', SICK_LEAVE: '病假',
}
const periods = Object.keys(periodLabels) as TrainingPeriod[]

function numeric(key: string, label: string, value: number | null, max: number, min = 0, decimals = 2, optional = false): SettingsField {
  return { key, label, value: value === null ? '' : String(value), max, min, decimals, optional, type: decimals ? 'digit' : 'number' }
}
function toggle(key: string, label: string, value: boolean): SettingsField { return { key, label, value, type: 'switch' } }

function penaltyGroup(label: string, key: string, penalty: Penalty): FieldGroup {
  return { label, fields: [
    numeric(key + '.reserve', '预备役扣分', penalty.reserve, 1000),
    numeric(key + '.other', '其他身份扣分', penalty.other, 1000),
  ] }
}

function form(context: PolicyContext, source: Record<string, unknown>, groups: FieldGroup[], previous?: PolicyForm): PolicyForm {
  const fields = groups.flatMap(group => group.fields)
  const edits = previous?.semester.id === context.semester.id
    ? Object.fromEntries(previous.groups.flatMap(group => group.fields)
      .filter(field => previous.values[field.key] !== field.value).map(field => [field.key, previous.values[field.key]])) : {}
  const values = Object.fromEntries(fields.map(field => [field.key, edits[field.key] ?? field.value]))
  return { source, semester: context.semester, version: context.version, groups, values,
    dirty: fields.some(field => field.value !== values[field.key]) }
}

export function volunteerForm(result: VolunteerResponse, previous?: PolicyForm) {
  const config = result.config
  return form(result, { config }, [
    { label: '全队规则', fields: [
      numeric('config.baseScore', '基础满分', config.baseScore, 10000, 1),
      numeric('config.fullHours', '全队满志愿时长（小时）', config.fullHours, 500),
      numeric('config.decimals', '时长保留小数位', config.decimals, 2, 0, 0),
      toggle('config.capAtFullHours', '发放时长按满时长封顶', config.capAtFullHours),
    ] },
    { label: '任务计分', fields: [
      numeric('config.taskRewards.LARGE', '大任务正常出勤加分', config.taskRewards.LARGE, 1000),
      numeric('config.taskRewards.SMALL', '小任务正常出勤加分', config.taskRewards.SMALL, 1000),
    ] },
    { label: '身份系数', fields: [
      ...Object.entries(identities).map(([key, label]) => numeric('config.coefficients.' + key, label, config.coefficients[key], 10, 0, 4)),
      toggle('config.fixedHours.retained', '留队按固定比例发放', config.fixedHours.retained),
      toggle('config.fixedHours.retired', '已退队按固定比例发放', config.fixedHours.retired),
    ] },
    ...colleges.map(item => item.value).filter(name => config.colleges[name]).map(name => ({ label: name, fields: [
      numeric('config.colleges.' + name + '.fullHours', '满志愿时长（留空跟随全队）', config.colleges[name].fullHours, 500, 0, 2, true),
      numeric('config.colleges.' + name + '.multiplier', '书院乘算系数', config.colleges[name].multiplier, 10, 0, 4),
    ] })),
    ...Object.entries(penalties).map(([key, label]) => penaltyGroup(label, 'config.penalties.' + key, config.penalties[key])),
  ], previous)
}

export function trainingForm(result: TrainingResponse, previous?: PolicyForm) {
  const { defaults, penalties: rules } = result
  return form(result, { defaults, penalties: rules }, [
    { label: '集合信息', fields: [
      { key: 'defaults.smallTime', label: '小训练集合时间', value: defaults.smallTime, type: 'time' },
      { key: 'defaults.largeTime', label: '大训练集合时间', value: defaults.largeTime, type: 'time' },
      { key: 'defaults.location', label: '默认集合地点', value: defaults.location, type: 'text' },
    ] },
    { label: '默认训练日', fields: weekdays.map(({ value, label }) => toggle('weekday.' + value, label, defaults.weekdays.includes(value))) },
    { label: '默认启用的训练类型', fields: periods.map(period => toggle('period.' + period, periodLabels[period], defaults.enabledPeriods.includes(period))) },
    penaltyGroup('小训练请假（非病假）', 'penalties.WEEKDAY_LEAVE', rules.WEEKDAY_LEAVE),
    penaltyGroup('大训练请假（非病假）', 'penalties.WEEKEND_LEAVE', rules.WEEKEND_LEAVE),
    penaltyGroup('特殊训练请假（非病假）', 'defaults.specialLeavePenalty', defaults.specialLeavePenalty),
  ], previous)
}

export function policyPayload(form: PolicyForm) {
  const payload: Record<string, unknown> = JSON.parse(JSON.stringify(form.source))
  for (const { fields } of form.groups) {
    for (const field of fields) {
      const raw = form.values[field.key]
      const [first, ...path] = field.key.split('.')
      if (first === 'weekday' || first === 'period') continue
      let value: unknown = raw
      if (field.type === 'number' || field.type === 'digit') {
        const text = String(raw).trim()
        const number = Number(text)
        const decimals = field.decimals ?? 2
        const scale = 10 ** decimals
        if (!text && field.optional) value = null
        else {
          if (!/^\d+(?:\.\d+)?$/.test(text) || number < (field.min ?? 0) || number > (field.max ?? Infinity)
            || Math.abs(number * scale - Math.round(number * scale)) > 0.000001) {
            throw new Error(field.label + '须填写 ' + field.min + ' 至 ' + field.max + ' 的数字，最多 ' + decimals + ' 位小数')
          }
          value = number
        }
      } else if (field.type === 'time' && !timeIsValid(String(raw))) throw new Error('请选择有效的' + field.label)
      else if (field.type === 'text') {
        value = String(raw).trim()
        if (!value) throw new Error('请填写' + field.label)
      }
      let parent = payload[first] as Record<string, unknown>
      for (const part of path.slice(0, -1)) parent = parent[part] as Record<string, unknown>
      parent[path[path.length - 1]] = value
    }
  }
  if (payload.defaults) {
    const defaults = payload.defaults as TrainingDefaults
    defaults.weekdays = weekdays.filter(day => form.values['weekday.' + day.value]).map(day => day.value)
    if (!defaults.weekdays.length) throw new Error('请至少选择一个默认训练日')
    defaults.enabledPeriods = periods.filter(period => form.values['period.' + period])
  }
  return { ...payload, expectedVersion: form.version }
}
