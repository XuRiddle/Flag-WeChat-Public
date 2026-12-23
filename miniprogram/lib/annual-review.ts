import { dateLabel } from './format'
import { routeParam } from './ui'

interface Attendance {
  recorded: number
  attended: number
  days: number
  firstDate: string | null
  lastDate: string | null
}

export interface AnnualReview {
  year: number
  years: number[]
  displayName: string
  theme: 'dawn' | 'ink' | 'sunset'
  message: string
  sections: string[]
  training?: Attendance & { leave: number; absent: number }
  months?: number[]
  tasks?: Attendance
  highlights?: { longestWeeks: number; busiestDate: string | null; busiestCount: number }
  duties?: { published: number; recorded: number; reviewed: number; issued: number }
  photos?: { id: string; caption: string }[]
}

function monthDay(date: string) { return dateLabel(date).replace(/^\d{4}年/, '') }

function attendancePage(kind: 'training' | 'tasks', stats: Attendance) {
  const { attended, recorded, days, firstDate, lastDate } = stats
  const title = kind === 'training' ? '训练足迹' : '出任务的日子'
  const dates = firstDate && lastDate && firstDate !== lastDate
    ? '从 ' + monthDay(firstDate) + ' 到 ' + monthDay(lastDate) : firstDate ? monthDay(firstDate) : ''
  const share = recorded ? Math.round(1000 * attended / recorded) / 10 : 0
  return { kind, title, key: kind, recorded, attended, days, dates, share }
}

function monthlyPage(months: number[]) {
  const max = Math.max(0, ...months)
  return {
    kind: 'months' as const, key: 'months', title: '每月的训练足迹',
    active: months.filter(count => count > 0).length,
    bars: months.map((count, index) => ({
      month: index + 1, count, height: max ? count * 100 / max : 0, peak: count > 0 && count === max,
    })),
  }
}

type Slide =
  | ReturnType<typeof attendancePage> & { leave?: number; absent?: number }
  | ReturnType<typeof monthlyPage>
  | { kind: 'cover'; key: string; title: string }
  | { kind: 'closing'; key: string; title: string; message: string }
  | { kind: 'photos'; key: string; title: string; caption: string; photoId: string }
  | { kind: 'highlights'; key: string; title: string; weeks: number; date: string; count: number }
  | { kind: 'duties'; key: string; title: string; duties: { label: string; count: number; unit: string }[] }

export function reviewSlides(review: AnnualReview) {
  const slides: Slide[] = []
  // The API supplies the authorized chapters in the year's chosen order. Never
  // infer an extra chapter from an optional payload left by an older server.
  for (const kind of new Set(review.sections)) {
    if (kind === 'cover') {
      slides.push({ kind, key: kind, title: '扉页' })
    } else if (kind === 'training' && review.training) {
      const { leave, absent } = review.training
      slides.push({ ...attendancePage(kind, review.training), leave, absent })
    } else if (kind === 'tasks' && review.tasks) {
      slides.push(attendancePage(kind, review.tasks))
    } else if (kind === 'months' && review.months?.length === 12) {
      slides.push(monthlyPage(review.months))
    } else if (kind === 'highlights' && review.highlights) {
      const { longestWeeks, busiestDate, busiestCount } = review.highlights
      slides.push({ kind, key: kind, title: '最长连续训练', weeks: longestWeeks,
        date: busiestDate ? monthDay(busiestDate) : '', count: busiestCount })
    } else if (kind === 'duties' && review.duties) {
      const { published, recorded, reviewed, issued } = review.duties
      slides.push({ kind, key: kind, title: '队务中的你', duties: [
        { label: '发布场次', count: published, unit: '场' },
        { label: '考勤或封账', count: recorded, unit: '场' },
        { label: '请假及销假审批', count: reviewed, unit: '次' },
        { label: '经办物资借出', count: issued, unit: '单' },
      ] })
    } else if (kind === 'photos') {
      for (const [index, photo] of (review.photos ?? []).entries()) {
        const photoId = routeParam(photo.id)
        if (photoId) slides.push({ kind, photoId, key: photoId, title: '队伍相册 · ' + (index + 1), caption: photo.caption })
      }
    } else if (kind === 'closing') {
      slides.push({ kind, key: kind, title: '写给你', message: review.message })
    }
  }
  return slides
}
