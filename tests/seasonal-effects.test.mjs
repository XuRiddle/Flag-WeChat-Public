import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { loadLibrary } from './page-fixture.mjs'

const snow = { revision: 1, enabled: true, effect: 'snow', density: 55, speed: 75, size: 100, opacity: 80, wind: 0 }

function property(style, key) {
  return Number.parseFloat(style.split(';').find(part => part.startsWith(key + ':')).slice(key.length + 1))
}

test('初次显示的雪花散布在屏幕各处', async () => {
  const Date = { now: () => 10000 }
  const effects = await loadLibrary('seasonal-effects', {}, { Date })
  const particles = effects.seasonalParticles({ ...snow, density: 100 })
  const quadrants = new Set()
  const phases = []
  for (const { style } of particles) {
    const left = property(style, 'left')
    const phase = -property(style, 'animation-delay') / property(style, 'animation-duration')
    quadrants.add((left < 50 ? '左' : '右') + (phase < 0.5 ? '上' : '下'))
    phases.push([left, phase])
  }
  assert.equal(quadrants.size, 4)
  const mean = axis => phases.reduce((sum, point) => sum + point[axis], 0) / phases.length
  const offsets = phases.map(([x, y]) => [x - mean(0), y - mean(1)])
  const covariance = offsets.reduce((sum, [x, y]) => sum + x * y, 0)
  const spread = axis => Math.sqrt(offsets.reduce((sum, point) => sum + point[axis] ** 2, 0))
  assert.ok(Math.abs(covariance / (spread(0) * spread(1))) < 0.6, '初始纵向相位不应跟随横坐标排成一条线')
})

test('切换页面后雪花的下落和摆动沿用同一个时间轴', async () => {
  let time = 10000
  const effects = await loadLibrary('seasonal-effects', {}, { Date: { now: () => time } })
  const holiday = await loadLibrary('christmas-decor')
  effects.publishSeasonalSettings(snow)
  const source = await readFile(new URL('../miniprogram/components/skin-shell/index.ts', import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } })
  let definition
  const skin = { skinStyle: () => '', subscribeSkin: () => () => {}, applyNativeSkin() {} }
  const modules = { skin, 'seasonal-effects': effects, 'christmas-decor': holiday }
  runInNewContext(outputText, {
    exports: {}, Component: value => { definition = value }, wx: { nextTick() {} },
    require: path => modules[path.split('/').pop()],
  })
  const mount = () => {
    const page = { ...definition.methods, data: { ...definition.data }, setDataCalls: 0,
      setData(changes) {
        if ('particles' in changes) this.setDataCalls++
        Object.assign(this.data, changes)
      },
    }
    definition.lifetimes.attached.call(page)
    definition.pageLifetimes.show.call(page)
    return page
  }
  const first = mount()
  const before = first.data.particles
  assert.ok(before.length)
  assert.equal(first.setDataCalls, 1, '挂载后紧接着显示页面不应重复启动浮屏')
  definition.pageLifetimes.hide.call(first)
  assert.equal(first.data.particles.length, 0)

  time += 4700
  const next = mount().data.particles
  for (const particle of before) {
    const continued = next.find(item => item.id === particle.id)
    assert.equal(property(continued.style, 'left'), property(particle.style, 'left'))
    for (const key of ['style', 'swayStyle']) {
      const duration = property(particle[key], 'animation-duration')
      const previousPhase = -property(particle[key], 'animation-delay')
      const continuedPhase = -property(continued[key], 'animation-delay')
      assert.equal(continuedPhase, (previousPhase + 4700) % duration)
    }
  }
})
