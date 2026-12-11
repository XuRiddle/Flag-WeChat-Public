import { api, ApiError } from '../../lib/api'
import { feedback, messageOf, reviewNote, routeParam, type Input } from '../../lib/ui'

type Preview = {
  sessionId: string; name: string; sessionType: 'TASK' | 'TRAINING'; revision: string;
  attendanceCount: number; leaveCount: number; cancellationCount: number; participantCount?: number;
  pendingDeduction?: number; pendingReward?: number;
}
const timers = new WeakMap<object, ReturnType<typeof setInterval>>()
const active = new WeakSet<object>()

Component({
  options: { styleIsolation: 'apply-shared' },
  properties: {
    sessionId: String, isTask: Boolean, allowCancel: Boolean, disabled: Boolean,
  },
  data: { busy: false, error: '', preview: null as Preview | null, confirmation: '', seconds: 0 },
  lifetimes: {
    attached() { active.add(this) },
    detached() { active.delete(this); this.stop(false) },
  },
  pageLifetimes: {
    show() { active.add(this) },
    hide() { active.delete(this); this.stop(); this.setData({ preview: null, confirmation: '' }) },
  },
  methods: {
    path() { return '/attendance/sessions/' + routeParam(this.properties.sessionId) },
    stop(reset = true) {
      const timer = timers.get(this)
      if (timer !== undefined) clearInterval(timer)
      timers.delete(this)
      if (reset && this.data.seconds) this.setData({ seconds: 0 })
    },
    async cancelSession() {
      if (!active.has(this) || this.properties.disabled || !this.properties.allowCancel || this.data.busy || this.data.seconds) return
      this.setData({ busy: true, error: '', preview: null, confirmation: '' })
      try {
        const reason = await reviewNote(this.properties.isTask ? '取消任务并留档' : '取消训练并留档', true)
        if (reason === null || !active.has(this)) return
        if (reason.length < 2 || reason.length > 300) throw new Error('请输入 2–300 字的取消原因')
        const result = await api<{ message: string }>(this.path() + '/cancel', { method: 'POST', data: { reason } })
        if (active.has(this)) { feedback(result.message); this.triggerEvent('changed', { erased: false }) }
      } catch (error) {
        if (active.has(this)) this.setData({ error: messageOf(error) })
      } finally { this.setData({ busy: false }) }
    },
    async loadPreview() {
      if (!active.has(this) || this.properties.disabled || this.data.busy || this.data.seconds) return
      const id = routeParam(this.properties.sessionId)
      if (!id) return
      this.setData({ busy: true, error: '', preview: null, confirmation: '' })
      try {
        const preview = await api<Preview>(this.path() + '/deletion-preview')
        if (!active.has(this) || this.properties.sessionId !== id) return
        if (preview.sessionId !== id || preview.sessionType !== (this.properties.isTask ? 'TASK' : 'TRAINING') || !/^[a-f0-9]{64}$/.test(preview.revision)) {
          throw new Error('场次已变化，请返回列表重新打开')
        }
        this.setData({ preview })
      } catch (error) {
        if (active.has(this)) this.setData({ error: error instanceof ApiError && error.status === 404
          ? '场次已发生变化或当前服务尚未开通抹除接口' : messageOf(error) })
      } finally { this.setData({ busy: false }) }
    },
    updateConfirmation(event: Input) {
      if (!this.data.busy && !this.data.seconds) this.setData({ confirmation: event.detail.value })
    },
    closePreview() {
      this.stop()
      this.setData({ preview: null, confirmation: '', error: '' })
    },
    startErase() {
      if (this.data.seconds) { this.stop(); return }
      const { preview, confirmation, busy } = this.data
      const phrase = this.properties.isTask ? '删除任务' : '删除训练'
      if (!active.has(this) || this.properties.disabled || busy || !preview || confirmation.trim() !== phrase) return
      const deadline = Date.now() + 3000
      this.setData({ seconds: 3, error: '' })
      const timer = setInterval(() => {
        if (!active.has(this) || this.properties.disabled || this.data.preview?.revision !== preview.revision) { this.stop(); return }
        const seconds = Math.max(0, Math.ceil((deadline - Date.now()) / 1000))
        if (seconds) this.setData({ seconds })
        else {
          this.stop()
          void this.erase(preview, phrase)
        }
      }, 150)
      timers.set(this, timer)
    },
    async erase(preview: Preview, phrase: string) {
      if (!active.has(this) || this.properties.disabled || this.data.busy || this.properties.sessionId !== preview.sessionId) return
      this.setData({ busy: true, error: '' })
      try {
        const result = await api<{ message: string }>(this.path(), {
          method: 'DELETE', data: { revision: preview.revision, confirmation: phrase },
        })
        if (active.has(this)) { this.closePreview(); feedback(result.message); this.triggerEvent('changed', { erased: true }) }
      } catch (error) {
        if (active.has(this)) this.setData({ preview: null, confirmation: '', error: messageOf(error) })
      } finally { this.setData({ busy: false }) }
    },
  },
})
