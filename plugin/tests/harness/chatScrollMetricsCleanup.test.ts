import { expect, it, vi } from 'vitest'
import { script } from '../e2e/helpers/chatScrollMatrix'

vi.mock('../e2e/helpers/shots', () => ({
  shotDir: () => '/sample-shots',
  shotPath: () => '/sample-shots',
}))

it.each([1, 6])(
  'releases metrics and CPU throttling when file cleanup fails (rate %s)',
  async (rate) => {
    const source = script('short', 'idle', false, 0, false, rate)
    const start = source.indexOf('  finally {', source.indexOf('  } catch (e) { report.error'))
    const end = source.indexOf('  return JSON.stringify(report)', start)
    expect(start).toBeGreaterThan(0)
    const releaseMetrics = vi.fn(async () => {})
    const cdp = vi.fn(async () => {})
    const run = new Function(
      'releaseMetrics',
      'cdp',
      `
    return (async () => {
      const realDebug = console.debug
      const window = { removeEventListener() {}, fetch: null }
      const nativeInput = () => {}, dragTrace = null, dragCompletion = null, frameReads = new Set()
      const frameClock = { wallMs: 0, cpuMs: 0, fps: 60 }
      const report = {}, trace = [], size = 'short', state = 'idle', phone = false
      const gestureIndex = 0
      const worstWheel = undefined
      const realFetch = () => {}, streamingAt = 0, session = null, initialTurn = null
      const chats = { tabOrder: { value: [] }, activeTabId: { value: null }, saveTabs() {} }
      const tabs = [], active = null, file = {}, path = 'sample'
      const app = { vault: { getAbstractFileByPath: () => true,
        delete: async () => { throw new Error('delete failed') } } }
      const require = () => ({ mkdirSync() {}, writeFileSync() {} })
      const debuggerApi = {}, attached = true, metricsHeld = true
      let stop = false, finishInitial = false, finishTool = null, frame = 1
      let touchDown = false, buttonDown = false, keyDown = false
      const cancelAnimationFrame = () => {}
      try {} ${source.slice(start, end)}
    })()
  `
    ) as (release: typeof releaseMetrics, send: typeof cdp) => Promise<void>
    await expect(run(releaseMetrics, cdp)).rejects.toThrow('delete failed')
    expect(releaseMetrics).toHaveBeenCalledOnce()
    if (rate > 1) expect(cdp).toHaveBeenCalledWith('Emulation.setCPUThrottlingRate', { rate: 1 })
  }
)
