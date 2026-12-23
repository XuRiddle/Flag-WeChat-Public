import { dateLabel } from './format'
import { colleges } from './member-admin'
import { defaultTrainingPeriod, hasDetailedSchedule, periodLabels, suggestedEndTime, timeIsValid, trainingMemberCategories, trainingMemberCategoryLabels, trainingScheduleFor,
  type TrainingDefaults, type TrainingMemberCategory, type TrainingPeriod, type TrainingScheduleDefaults } from './publication'
import { shiftDays, weekdays } from './schedule'

export type SettingsTab = 'archives' | 'volunteer' | 'training' | 'automation' | 'protection'
export type PolicyTab = 'volunteer' | 'training'

// The old training-only endpoint rejects a positive special-leave score.
export const policyPath = '/scoring/config'

export const attendanceAutomationPaths = {
  TRAINING: '/attendance/automation-settings', TASK: '/attendance/automation-settings/tasks',
}
export const automationKeys = ['closeAfterHours', 'sealAfterHours'] as const
export type AutomationKey = typeof automationKeys[number]
export type AttendanceAutomation = Record<AutomationKey, number> & { revision: number }
export type AutomationForm = { source: AttendanceAutomation; values: Record<AutomationKey, string> }

export function automationForm(source: AttendanceAutomation, previous?: AutomationForm): AutomationForm {
  function field(key: AutomationKey) {
    return previous && previous.values[key] !== String(previous.source[key]) ? previous.values[key] : String(source[key])
  }
  return { source, values: { closeAfterHours: field('closeAfterHours'), sealAfterHours: field('sealAfterHours') } }
}

export function automationChanged(form: AutomationForm) {
  return automationKeys.some(key => form.values[key] !== String(form.source[key]))
}

export function automationPayload(form: AutomationForm) {
  const [closeAfterHours, sealAfterHours] = automationKeys.map(key => {
    const input = form.values[key].trim()
    const hours = Number(input)
    if (!/^\d+$/.test(input) || hours > 2147483647) throw new Error('两项等待时间都须填写 0 至 2147483647 的整数小时')
    return hours
  })
  if (closeAfterHours + sealAfterHours > 2147483647) throw new Error('两段等待时间合计过长，请缩短后保存')
  return { closeAfterHours, sealAfterHours, expectedRevision: form.source.revision }
}

export interface SemesterArchive {
  id: string
  name: string
  startsOn: string
  endsOn: string
  isActive: boolean
  baseHours: number
  suggestion?: { name: string; startsOn: string; endsOn: string; baseHours: number }
  status: 'DRAFT' | 'ACTIVE' | 'REVIEW' | 'CLOSED'
  memberCount: number
  sessionCount: number
  leaveCount: number
  scoreEventCount: number
  pendingLeaveCount: number
  pendingCancellationCount: number
  openSessionCount: number
  openTrainingCount?: number
  openTaskCount?: number
  firstOpenTrainingId?: string | null
  firstOpenTaskId?: string | null
  finalizedMemberCount: number
}
export type SemesterAction = 'activate' | 'start-review' | 'resume' | 'close'

const semesterStatuses: Record<SemesterArchive['status'], string> = {
  DRAFT: '待启用', ACTIVE: '进行中', REVIEW: '结算复核', CLOSED: '已结算',
}
export const semesterActions: Record<SemesterAction, { label: string; detail: string }> = {
  activate: { label: '启用学期', detail: '后续请假、考勤和计分将进入此学期。' },
  'start-review': { label: '进入结算复核', detail: '队员暂时无法提交新的请假，审批人员仍可处理遗留记录。' },
  resume: { label: '退出复核', detail: '恢复此学期的日常使用。' },
  close: { label: '完成结算', detail: '锁定本学期记录并保存原始志愿时长。后续可在网页版按新规则重算并另存版本。' },
}
export function archiveRow(item: SemesterArchive) {
  const hasPending = Boolean(item.pendingLeaveCount || item.pendingCancellationCount || item.openSessionCount)
  return { ...item, statusLabel: semesterStatuses[item.status], hasPending, dates: dateLabel(item.startsOn) + ' 至 ' + dateLabel(item.endsOn),
    nextStartsOn: item.isActive ? shiftDays(item.endsOn, 1) : '' }
}

type SettingValue = string | boolean
type SettingsField = {
  key: string; label: string; type: 'number' | 'digit' | 'switch' | 'text' | 'time'
  value: SettingValue; optional?: boolean; min?: number; max?: number; decimals?: number
  when?: string; day?: string; hint?: string; invert?: boolean
}
type FieldGroup = { label: string; fields: SettingsField[] }
type Penalty = { reserve: number; other: number }

interface VolunteerPolicy {
  baseScore: number; fullHours: number; decimals: number; capAtFullHours: boolean
  coefficients: Record<string, number>; fixedHours: { retained: boolean; retired: boolean }
  taskRewards: { LARGE: number; SMALL: number }
  taskExceptions?: { LARGE: number; SMALL: number }
  normalTrainingScores?: { WEEKDAY: number; WEEKEND: number }
  specialTrainingReward?: number | null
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
  // In the original API only these pairs store the amount to subtract.
  return { label, fields: [
    { ...numeric(key + '.reserve', '预备役分值', -penalty.reserve, 1000, -1000), invert: true },
    { ...numeric(key + '.other', '其他身份分值', -penalty.other, 1000, -1000), invert: true },
  ] }
}

function form(context: PolicyContext, source: Record<string, unknown>, groups: FieldGroup[], previous?: PolicyForm): PolicyForm {
  const fields = groups.flatMap(group => group.fields)
  const edits = previous?.semester.id === context.semester.id
    ? Object.fromEntries(previous.groups.flatMap(group => group.fields)
      .filter(field => previous.values[field.key] !== field.value).map(field => [field.key, previous.values[field.key]])) : {}
  const values = Object.fromEntries(fields.map(field => [field.key, edits[field.key] ?? field.value]))
  const result = { source, semester: context.semester, version: context.version, groups, values }
  return { ...result, dirty: policyChanged(result) }
}

export function policyChanged({ groups, values }: Pick<PolicyForm, 'groups' | 'values'>) {
  return groups.some(group => group.fields.some(field => (!field.when || values[field.when]) && (!field.day || values[field.day])
    && field.value !== values[field.key]))
}

export function volunteerForm(result: VolunteerResponse, previous?: PolicyForm) {
  const config = result.config
  const exceptions = config.taskExceptions ?? { LARGE: -config.taskRewards.LARGE, SMALL: -config.taskRewards.SMALL }
  return form(result, { config }, [
    { label: '全队规则', fields: [
      numeric('config.baseScore', '基础满分', config.baseScore, 10000, 1),
      numeric('config.fullHours', '全队满志愿时长（小时）', config.fullHours, 500),
      numeric('config.decimals', '时长保留小数位', config.decimals, 2, 0, 0),
      toggle('config.capAtFullHours', '发放时长按满时长封顶', config.capAtFullHours),
    ] },
    { label: '任务计分', fields: [
      numeric('config.taskRewards.LARGE', '大任务正常出勤', config.taskRewards.LARGE, 1000, -1000),
      numeric('config.taskRewards.SMALL', '小任务正常出勤', config.taskRewards.SMALL, 1000, -1000),
      ...(config.taskExceptions || config.normalTrainingScores ? [
        numeric('config.taskExceptions.LARGE', '大任务异常', exceptions.LARGE, 1000, -1000),
        numeric('config.taskExceptions.SMALL', '小任务异常', exceptions.SMALL, 1000, -1000),
      ] : []),
    ] },
    ...(config.normalTrainingScores ? [{ label: '常规训练计分', fields: [
      numeric('config.normalTrainingScores.WEEKDAY', '小训练正常出勤', config.normalTrainingScores.WEEKDAY, 1000, -1000),
      numeric('config.normalTrainingScores.WEEKEND', '大训练正常出勤', config.normalTrainingScores.WEEKEND, 1000, -1000),
    ] }] : []),
    ...(config.specialTrainingReward !== undefined ? [{ label: '特殊训练计分', fields: [{
      ...numeric('config.specialTrainingReward', '特殊训练正常出勤', config.specialTrainingReward, 1000, -1000, 2, true),
      hint: '可留空。保存后按当前学期规则重算。',
    }] }] : []),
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

function scheduleGroup(label: string, schedule: TrainingScheduleDefaults, category?: TrainingMemberCategory): FieldGroup {
  const prefix = category ? 'defaults.byMemberCategory.' + category : 'defaults'
  const dayKey = category ? 'weekday.' + category + '.' : 'weekday.'
  return { label, fields: [
    { key: prefix + '.smallTime', label: '小训练集合时间', value: schedule.smallTime, type: 'time' },
    numeric(prefix + '.smallDurationMinutes', '小训练时长（分钟）', schedule.smallDurationMinutes ?? 60, 1439, 1, 0),
    { key: prefix + '.largeTime', label: '大训练集合时间', value: schedule.largeTime, type: 'time' },
    numeric(prefix + '.largeDurationMinutes', '大训练时长（分钟）', schedule.largeDurationMinutes ?? 180, 1439, 1, 0),
    { key: prefix + '.location', label: '默认集合地点', value: schedule.location, type: 'text' },
    ...weekdays.flatMap(({ value, label }) => [
      toggle(dayKey + value, label, schedule.weekdays.includes(value)),
      { ...toggle(dayKey + value + '.large', label + '安排大训练', defaultTrainingPeriod(schedule, value) === 'WEEKEND'), day: dayKey + value },
    ]),
  ] }
}

export function trainingForm(result: VolunteerResponse | TrainingResponse, previous?: PolicyForm) {
  const defaults = 'config' in result ? result.config.trainingDefaults : result.defaults
  const rules = 'config' in result ? result.config.penalties : result.penalties
  const source = 'config' in result ? { config: result.config } : {}
  const detailed = hasDetailedSchedule(defaults) || ('config' in result && Boolean(result.config.normalTrainingScores))
  const shared = scheduleGroup('全队共用 · 集合信息和训练日', defaults)
  if (!detailed) shared.fields = shared.fields.filter(field => !field.day && !field.key.endsWith('DurationMinutes'))
  return form(result, { ...source, defaults, penalties: rules }, [
    shared,
    ...(detailed ? trainingMemberCategories : []).map(category => {
      const when = 'independent.' + category
      const label = trainingMemberCategoryLabels[category]
      const group = scheduleGroup(label + ' · 默认安排', trainingScheduleFor(defaults, category), category)
      return { ...group, fields: [
        toggle(when, '使用独立默认安排', Boolean(defaults.byMemberCategory?.[category])),
        ...group.fields.map(field => ({ ...field, when })),
      ] }
    }),
    { label: '默认启用的训练类型', fields: periods.map(period => toggle('period.' + period, periodLabels[period], defaults.enabledPeriods.includes(period))) },
    penaltyGroup('小训练请假（非病假）', 'penalties.WEEKDAY_LEAVE', rules.WEEKDAY_LEAVE),
    penaltyGroup('大训练请假（非病假）', 'penalties.WEEKEND_LEAVE', rules.WEEKEND_LEAVE),
    penaltyGroup('特殊训练请假（非病假）', 'defaults.specialLeavePenalty', defaults.specialLeavePenalty),
  ], previous)
}

export function policyPayload(form: PolicyForm) {
  const payload: Record<string, unknown> = JSON.parse(JSON.stringify(form.source))
  const defaults = payload.defaults as TrainingDefaults | undefined
  const config = payload.config as VolunteerPolicy | undefined
  // Old policies infer task exceptions from the normal points. Freeze the
  // displayed values only on a task edit, never on an unrelated save.
  if (!defaults && config?.normalTrainingScores && !config.taskExceptions && form.groups.some(group => group.fields.some(
    field => field.key.startsWith('config.task') && form.values[field.key] !== field.value))) {
    config.taskExceptions = { LARGE: -config.taskRewards.LARGE, SMALL: -config.taskRewards.SMALL }
  }
  const days = (category?: TrainingMemberCategory) => {
    const prefix = category ? 'weekday.' + category + '.' : 'weekday.'
    const selected = weekdays.filter(day => form.values[prefix + day.value]).map(day => day.value)
    if (!selected.length) throw new Error('请至少选择一个' + (category ? trainingMemberCategoryLabels[category] : '') + '默认训练日')
    return { weekdays: selected, largeWeekdays: selected.filter(day => form.values[prefix + day + '.large']) }
  }
  const activeCategories = trainingMemberCategories.filter(category => form.values['independent.' + category])
  if (defaults && (defaults.byMemberCategory || activeCategories.length)) {
    const categorySchedules: NonNullable<TrainingDefaults['byMemberCategory']> = {}
    for (const category of activeCategories) {
      categorySchedules[category] = { smallTime: defaults.smallTime, largeTime: defaults.largeTime, location: defaults.location, ...days(category) }
    }
    defaults.byMemberCategory = categorySchedules
  }
  for (const { fields } of form.groups) {
    for (const field of fields) {
      const raw = form.values[field.key]
      const [first, ...path] = field.key.split('.')
      if (path[0] === 'taskExceptions' && !config?.taskExceptions) continue
      if (first === 'weekday' || first === 'period' || first === 'independent' || (field.when && !form.values[field.when])) continue
      let value: unknown = raw
      if (field.type === 'number' || field.type === 'digit') {
        const text = String(raw).trim()
        const number = Number(text)
        const decimals = field.decimals ?? 2
        const scale = 10 ** decimals
        if (!text && field.optional) value = null
        else {
          const validNumber = (field.min ?? 0) < 0 ? /^[+-]?\d+(?:\.\d{1,2})?$/ : /^\d+(?:\.\d+)?$/
          if (!validNumber.test(text) || number < (field.min ?? 0) || number > (field.max ?? Infinity)
            || Math.abs(number * scale - Math.round(number * scale)) > 0.000001) {
            throw new Error(field.label + '须填写 ' + field.min + ' 至 ' + field.max + ' 的数字，最多 ' + decimals + ' 位小数')
          }
          value = field.invert ? -number || 0 : number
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
  if (defaults) {
    const detailed = 'defaults.smallDurationMinutes' in form.values
    const scheduleDays = days()
    defaults.weekdays = scheduleDays.weekdays
    if (detailed) defaults.largeWeekdays = scheduleDays.largeWeekdays
    defaults.enabledPeriods = periods.filter(period => form.values['period.' + period])
    for (const schedule of detailed ? [defaults, ...Object.values(defaults.byMemberCategory ?? {})] : []) {
      if (!suggestedEndTime(schedule.smallTime, 'WEEKDAY', schedule) || !suggestedEndTime(schedule.largeTime, 'WEEKEND', schedule)) {
        throw new Error('训练结束时间须在当天，请调整集合时间或时长')
      }
    }
    if (config) {
      Object.assign(config, { trainingDefaults: defaults, penalties: payload.penalties })
      return { config, expectedVersion: form.version }
    }
  }
  return { ...payload, expectedVersion: form.version }
}
