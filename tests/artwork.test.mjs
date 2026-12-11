import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { loadLibrary } from './page-fixture.mjs'

const site = 'https://guard.example.org'
const localSite = 'http://127.0.0.1:5174'
const particleField = { widthPercent: 124, leftPercent: -14, leftFadeEndPercent: 5, fadeStartPercent: 86 }
const particleStyle = '--particle-width:124%;--particle-left:-14%;--particle-left-fade-end:5%;--particle-fade-start:86%;'
const names = [
  'crimson-cover', 'formation-cover', 'crimson-hero', 'formation-hero',
  'crimson-foreground', 'crimson-ribbons', 'crimson-particles', 'christmas-header', 'christmas-footer',
  'crimson-top-hat', 'crimson-knit', 'dawn-bobble', 'dawn-earflaps',
]

test('远程素材关闭或 API 尚未配置时，始终显示随包素材', async () => {
  for (const remoteArtworkEnabled of [false, true]) {
    const artwork = await loadLibrary('artwork', {
      config: { remoteArtworkEnabled, apiBase() { throw new Error('missing endpoint') } },
    }, {
      wx: {
        getNetworkType: ({ success }) => success({ networkType: 'wifi' }),
        request() { assert.fail('unexpected request for artwork') },
      },
    })
    artwork.checkArtworkNetwork()
    assert.equal(artwork.artworkLayers('crimson-orbit').length, 0)
  }
})

test('有网再取高清素材，新版清单只接受同站素材路径', async () => {
  let onConnection
  let now = 0
  const requests = []
  const artwork = await loadLibrary('artwork', {
    config: { remoteArtworkEnabled: true, apiBase: () => site + '/mini/api' },
  }, {
    Date: { now: () => now },
    wx: {
      onNetworkStatusChange: callback => { onConnection = callback },
      getNetworkType: ({ success }) => success({ networkType: 'none' }),
      request: options => requests.push(options),
    },
  })

  artwork.watchArtworkNetwork()
  artwork.checkArtworkNetwork()
  assert.equal(requests.length, 0)
  assert.equal(artwork.artworkLayers('crimson-orbit').length, 0)
  onConnection({ isConnected: true })
  assert.equal(requests[0].url, site + '/mini-artwork.json')
  assert.equal(artwork.artworkLayers('crimson-orbit').length, 0)

  const assets = Object.fromEntries(names.map(key => [key, '/assets/' + key + '-published.webp']))
  requests[0].success({ statusCode: 200, data: { version: 1, assets: { ...assets, 'crimson-ribbons': 'https://example.invalid/art.webp' } } })
  assert.equal(artwork.artworkLayers('crimson-orbit').length, 0)
  now = 31000
  onConnection({ isConnected: true })
  requests[1].success({ statusCode: 200, data: { version: 1, assets, particleField } })
  assert.deepEqual(Array.from(artwork.artworkLayers('crimson-orbit'), layer => layer.src), [
    site + assets['crimson-ribbons'], site + assets['crimson-foreground'], site + assets['crimson-particles'],
  ])
  assert.equal(artwork.artworkParticleStyle(), particleStyle)
  onConnection({ isConnected: false })
  assert.equal(artwork.artworkLayers('formation-cover').length, 0)
})

test('开发版从本地网页构建加载共用粒子图和边缘配置', async () => {
  const requests = []
  const artwork = await loadLibrary('artwork', {
    config: { remoteArtworkEnabled: true, apiBase: () => 'http://127.0.0.1:3001/api', localArtworkSite: localSite },
  }, {
    wx: { getNetworkType: ({ success }) => success({ networkType: 'wifi' }), request: options => requests.push(options) },
  })
  artwork.checkArtworkNetwork()
  assert.equal(requests[0].url, localSite + '/mini-artwork.json')
  assert.equal(artwork.artworkLayers('crimson-orbit').length, 0)
  const assets = Object.fromEntries(names.map(key => [key, '/assets/' + key + '-local.webp']))
  requests[0].success({ statusCode: 200, data: { version: 1, assets, particleField } })
  assert.equal(artwork.artworkLayers('crimson-orbit')[2].src, localSite + assets['crimson-particles'])
  assert.equal(artwork.artworkParticleStyle(), particleStyle)
})

test('人物和动效图层齐备才换高清，超时保留本地原图，重连可以再试', async () => {
  const source = await readFile(new URL('../miniprogram/components/artwork-image/index.ts', import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } })
  let definition, onChange, nextTimer = 0
  const timers = new Map()
  let available = [], style = ''
  runInNewContext(outputText, {
    exports: {},
    Component: value => { definition = value },
    require: () => ({
      artworkLayers: () => available,
      artworkParticleStyle: () => style,
      subscribeArtwork: callback => { onChange = callback; return () => { onChange = null } },
    }),
    setTimeout: callback => { const id = ++nextTimer; timers.set(id, callback); return id },
    clearTimeout: id => timers.delete(id),
  })
  const view = {
    ...definition.methods,
    data: { ...definition.data },
    properties: { artwork: 'crimson-orbit' },
    setData(changes) { Object.assign(this.data, changes) },
  }
  const event = key => ({ currentTarget: { dataset: { key } } })

  definition.lifetimes.attached.call(view)
  assert.equal(view.data.ready, false)
  assert.equal(view.data.layers.length, 0)
  available = ['ribbons', 'portrait', 'particles'].map(role => ({ role, src: site + '/assets/' + role + '.webp' }))
  onChange()
  const firstAttempt = Array.from(view.data.layers, layer => layer.key)
  view.loadLayer(event(firstAttempt[0]))
  view.loadLayer(event(firstAttempt[1]))
  assert.equal(view.data.ready, false)
  const [[timerId, timeout]] = timers
  timers.delete(timerId)
  timeout()
  assert.equal(view.data.layers.length, 0)
  assert.equal(view.data.ready, false)

  onChange()
  const retry = Array.from(view.data.layers, layer => layer.key)
  assert.notDeepEqual(retry, firstAttempt)
  view.loadLayer(event(firstAttempt[2]))
  view.loadLayer(event(retry[0]))
  view.loadLayer(event(retry[1]))
  assert.equal(view.data.ready, false)
  view.loadLayer(event(retry[2]))
  assert.equal(view.data.ready, true)
  assert.equal(timers.size, 0)
  style = particleStyle
  onChange()
  assert.equal(view.data.particleStyle, particleStyle)
  assert.deepEqual(Array.from(view.data.layers, layer => layer.key), retry)
  definition.lifetimes.detached.call(view)
  assert.equal(onChange, null)
})
