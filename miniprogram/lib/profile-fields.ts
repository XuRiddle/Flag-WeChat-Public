export type Choice = { value: string; label: string }
export type FieldDef = { key: string; label: string; max?: number; unit?: string; range?: [number, number]; choices?: Choice[] }
export type Field = FieldDef & { value: string; original: string; display: string; selection: number }

export const choice = (value: string, label = value): Choice => ({ value, label })
const optional = (choices: Choice[]) => [choice('', '未填写'), ...choices]
const sizes = optional(['165', '170', '175', '180', '185', '190', '195'].map(value => choice(value)))
const shoeSizes = optional(Array.from({ length: 41 }, (_, index) => choice(String(30 + index * .5))))
export const profileFields: Array<{ title: string; items: FieldDef[] }> = [
  { title: '联系方式与书院', items: [
    { key: 'college', label: '书院' }, { key: 'phone', label: '手机号', max: 30 },
    { key: 'email', label: '邮箱', max: 120 }, { key: 'dormitory', label: '宿舍', max: 120 },
  ] },
  { title: '基本资料', items: [
    { key: 'gender', label: '性别', choices: optional([choice('MALE', '男'), choice('FEMALE', '女'), choice('OTHER', '其他')]) },
    { key: 'ethnicity', label: '民族', max: 30 },
    { key: 'politicalStatus', label: '政治面貌', choices: optional(['群众', '共青团员', '党员', '预备党员', '其他'].map(value => choice(value))) },
  ] },
  { title: '服装尺码（选填）', items: [
    { key: 'heightCm', label: '身高', unit: 'cm', range: [50, 250] },
    { key: 'weightKg', label: '体重', unit: 'kg', range: [10, 300] },
    { key: 'clothingSize', label: '衣服尺码', choices: sizes },
    { key: 'trouserSize', label: '裤子尺码', choices: sizes },
    { key: 'shoeSize', label: '鞋码（欧码）', choices: shoeSizes },
    { key: 'headCircumferenceCm', label: '头围', unit: 'cm', range: [30, 80] },
    { key: 'shoulderWidthCm', label: '肩宽', unit: 'cm', range: [5, 100] },
    { key: 'sleeveLengthCm', label: '袖长', unit: 'cm', range: [5, 120] },
    { key: 'chestCircumferenceCm', label: '胸围', unit: 'cm', range: [20, 250] },
    { key: 'waistCircumferenceCm', label: '腰围', unit: 'cm', range: [20, 250] },
    { key: 'hipCircumferenceCm', label: '臀围', unit: 'cm', range: [20, 250] },
    { key: 'trouserLengthCm', label: '裤长', unit: 'cm', range: [20, 160] },
    { key: 'calfCircumferenceCm', label: '小腿围', unit: 'cm', range: [5, 100] },
    { key: 'footLengthCm', label: '脚长', unit: 'cm', range: [5, 50] },
  ] },
]

export type FieldSection = { title: string; items: Field[] }

export function formSections(definitions: Array<{ title: string; items: FieldDef[] }>,
  values: Record<string, unknown>, colleges: Choice[]): FieldSection[] {
  return definitions.map(section => ({
    title: section.title,
    items: section.items.map(field => {
      const original = String(values[field.key] ?? '')
      const options = field.key === 'college' ? colleges : field.choices
      const legacyChoice = original && options && !options.some(option => option.value === original) ? choice(original) : null
      const choices = options && legacyChoice ? [...options, legacyChoice] : options
      const selection = Math.max(0, choices?.findIndex(option => option.value === original) ?? 0)
      return { ...field, choices, value: original, original, selection, display: choices ? choices[selection]?.label ?? original : original }
    }),
  }))
}

export function updateField(sections: FieldSection[], key: string, value: string) {
  return sections.map(section => ({
    ...section,
    items: section.items.map(item => {
      if (item.key !== key) return item
      const selection = Math.max(0, item.choices?.findIndex(option => option.value === value) ?? 0)
      return { ...item, value, selection, display: item.choices?.[selection]?.label ?? value }
    }),
  }))
}

export function fieldChanges(sections: FieldSection[]) {
  const data: Record<string, unknown> = {}
  for (const item of sections.flatMap(section => section.items)) {
    const value = item.value.trim()
    if (value === item.original) continue
    if (item.range && value) {
      const [min, max] = item.range
      if (!/^\d+(?:\.\d)?$/.test(value) || Number(value) < min || Number(value) > max) {
        throw new Error(item.label + '应在 ' + min + '–' + max + ' ' + item.unit + ' 内，最多一位小数')
      }
      data[item.key] = Number(value)
    } else {
      data[item.key] = value || null
    }
  }
  return data
}
