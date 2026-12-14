import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { evalJson, evalLong, evalRaw, reloadApp } from './helpers/obsidianCli'
import { shotDir } from './helpers/shots'

const shots = shotDir('map-pin-kinds')
const original = evalJson<{ size: number[]; mobile: boolean; dark: boolean }>(`({
  size: require('electron').remote.getCurrentWindow().getSize(),
  mobile: document.body.classList.contains('is-mobile'),
  dark: document.body.classList.contains('theme-dark')
})`)

afterAll(async () => {
  evalRaw(`require('electron').remote.getCurrentWindow().setSize(${original.size.join(',')})`)
  await reloadApp(`app.emulateMobile(${original.mobile})`)
  evalRaw(
    `document.body.toggleClass('theme-dark', ${original.dark}); document.body.toggleClass('theme-light', ${!original.dark})`
  )
})

describe.each([
  [false, false],
  [false, true],
  [true, false],
  [true, true],
])('renders distinct pins, mobile=%s dark=%s', (mobile, dark) => {
  // Shared reload-lock admission is setup, not time spent rendering pins.
  beforeAll(async () => {
    evalRaw(
      `require('electron').remote.getCurrentWindow().setSize(${mobile ? '390,844' : '1000,800'})`
    )
    await reloadApp(`app.emulateMobile(${mobile})`)
  }, 360_000)
  it('renders the pin shapes and sizes', async () => {
    const result = await evalLong(`(async () => {
    document.body.toggleClass('theme-dark', ${dark})
    document.body.toggleClass('theme-light', ${!dark})
    const root = document.createElement('div')
    Object.assign(root.style, { position: 'fixed', left: '16px', right: '16px', top: '100px', height: '420px', zIndex: '1000' })
    document.body.appendChild(root)
    let handle
    try {
      const kinds = [{ icon: 'coffee' }, { icon: 'bed' }, { mark: 'A' }, { mark: 'B' }, { mark: '2' }, {}, { icon: 'trees', color: '#238b57' }, { icon: 'no-such-glyph' }]
      handle = await window.__abeleTest.renderMap(root, {
        points: kinds.map((kind, i) => ({ lat: 48.858 + Math.floor(i / 4) * .004, lon: 2.288 + (i % 4) * .004, ...kind })),
        // Pin geometry must be testable offline. Keep a real style/source/load event
        // and attribution, without measuring a public tile server's latency.
        style: 'data:application/json,' + encodeURIComponent(JSON.stringify({
          version: 8,
          sources: { sample: { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, attribution: '<a href="https://example.test">Sample map</a>' } },
          layers: [
            { id: 'background', type: 'background', paint: { 'background-color': '${dark ? '#202020' : '#f0f0f0'}' } },
            { id: 'sample', type: 'circle', source: 'sample' },
          ],
        })),
        lines: [], center: { lat: 48.86, lon: 2.294 }, zoom: 14, height: 420, interactive: true,
      })
      // Pins mount before the local style finishes loading. Attribution is
      // populated from the source and folded by renderMap's load handler.
      const deadline = Date.now() + 45000
      while (!root.querySelector('.maplibregl-ctrl-attrib a') || root.querySelector('.maplibregl-compact-show')) {
        if (Date.now() > deadline) throw new Error('Local map style did not finish loading before capture')
        await new Promise(resolve => setTimeout(resolve, 100))
      }
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      const pins = [...root.querySelectorAll('.abele-map__pin')]
      const badges = pins.filter(pin => pin.classList.contains('mod-badge'))
      const image = await require('electron').remote.getCurrentWindow().webContents.capturePage()
      require('fs').writeFileSync(${JSON.stringify(shots)} + '/${mobile ? 'phone' : 'desktop'}-${dark ? 'dark' : 'light'}.png', image.toPNG())
      return JSON.stringify({ pins: pins.length, badges: badges.length, glyphs: badges.filter(pin => pin.querySelector('svg')).length, widths: badges.map(pin => pin.getBoundingClientRect().width) })
    } finally { handle?.destroy(); root.remove() }
  })()`)
    expect(JSON.parse(result)).toEqual({
      pins: 8,
      badges: 6,
      glyphs: 3,
      widths: [24, 24, 24, 24, 24, 24],
    })
  }, 60000)
})
