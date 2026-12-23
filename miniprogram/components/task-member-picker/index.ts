import { memberLabel } from '../../lib/format'
import type { RosterMember } from '../../lib/task-roster'
import type { Input, NumberPicker, Tap } from '../../lib/ui'

type Row = RosterMember & { group: string; selected: boolean }
const filters = { search: '', squadron: 0, unit: 0, selectedOnly: false }

function choices(all: string, names: Array<string | null>) {
  return [all, ...Array.from(new Set(names.filter((name): name is string => Boolean(name)))).sort((a, b) => a.localeCompare(b, 'zh-CN'))]
}

Component({
  properties: {
    members: { type: Array, value: [] as RosterMember[] },
    selectedIds: { type: Array, value: [] as string[] },
    disabled: Boolean,
  },
  data: {
    ...filters, squadrons: ['全部中队'], units: ['全部组别'], rows: [] as Row[],
    canAdd: false, canRemove: false,
  },
  observers: {
    members(members: RosterMember[]) {
      this.setData({ ...filters,
        squadrons: choices('全部中队', members.map(item => item.squadronName)),
        units: choices('全部组别', members.map(item => item.orgUnit)),
      })
      this.filter()
    },
    selectedIds() { this.filter() },
  },
  methods: {
    filter() {
      const { search, squadron, unit, squadrons, units, selectedOnly, members, selectedIds } = this.data
      const selected = new Set(selectedIds)
      const keyword = search.trim().toLowerCase()
      const rows = members.filter(item => (!selectedOnly || selected.has(item.id))
        && (!squadron || item.squadronName === squadrons[squadron]) && (!unit || item.orgUnit === units[unit])
        && (!keyword || [item.displayName, item.username, item.orgUnit, item.squadronName, memberLabel(item.memberType)]
          .some(value => value?.toLowerCase().includes(keyword))))
        .sort((a, b) => a.displayName.localeCompare(b.displayName, 'zh-CN') || a.id.localeCompare(b.id))
        .map(item => ({ ...item, selected: selected.has(item.id),
          selectionNote: item.selectionDisabled ? item.selectionNote?.replace(/；可取消勾选此成员$/, '') : item.selectionNote,
          group: [item.squadronName, item.orgUnit, memberLabel(item.memberType)].filter(Boolean).join(' · ') }))
      this.setData({ rows, canAdd: rows.some(item => !item.selected && !item.selectionDisabled),
        canRemove: rows.some(item => item.selected && !item.selectionDisabled) })
    },
    searchMembers(event: Input) { this.setData({ search: event.detail.value }); this.filter() },
    changeFilter(event: NumberPicker) {
      const index = Number(event.detail.value)
      if (event.currentTarget.dataset.field === 'squadron') this.setData({ squadron: index })
      else this.setData({ unit: index })
      this.filter()
    },
    toggleSelected() { this.setData({ selectedOnly: !this.data.selectedOnly }); this.filter() },
    resetFilters() { this.setData(filters); this.filter() },
    toggle(event: Tap) {
      const row = this.data.rows.find(item => item.id === event.currentTarget.dataset.id)
      if (row) this.choose([row], !row.selected)
    },
    chooseVisible(event: Tap) { this.choose(this.data.rows, event.currentTarget.dataset.action === 'add') },
    choose(rows: Row[], add: boolean) {
      if (this.data.disabled) return
      const ids = new Set(this.data.selectedIds)
      const before = ids.size
      for (const row of rows) {
        if (row.selectionDisabled) continue
        if (add) ids.add(row.id)
        else ids.delete(row.id)
      }
      if (before !== ids.size) this.triggerEvent('selection', { ids: Array.from(ids) })
    },
  },
})
