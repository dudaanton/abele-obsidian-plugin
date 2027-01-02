import { expect, it, vi } from 'vitest'
import { ScriptExecutor } from '@/scripting/ScriptExecutor'
import { ScriptRuns } from '@/scripting/ScriptRuns'
import { AbeleConfig } from '@/services/AbeleConfig'

it('reuses one status bar item across 200 runs and removes it on disposal', () => {
  const bar = document.createElement('div')
  document.body.appendChild(bar)
  const addStatusBarItem = vi.fn(() => bar.appendChild(document.createElement('div')))
  const config = AbeleConfig.getInstance()
  const previous = config.plugin
  config.plugin = { addStatusBarItem } as never
  const admission = { admit: vi.fn(), execute: vi.fn(), showParamForm: vi.fn() }
  const executor = new ScriptExecutor(admission)
  const runs = ScriptRuns.getInstance()
  try {
    executor['renderStatusBar']()
    expect(addStatusBarItem).not.toHaveBeenCalled()
    for (let i = 0; i < 200; i++) {
      const id = runs.start({
        path: 'Sample/hook.js',
        name: 'Sample hook',
        params: {},
        source: 'automation',
        stop: () => {},
      })
      executor['renderStatusBar']()
      runs.finish(id, '')
      executor['renderStatusBar']()
    }
    expect(addStatusBarItem).toHaveBeenCalledOnce()
    const item = addStatusBarItem.mock.results[0].value
    expect(item.parentElement).toBe(bar)
    expect(item.hidden).toBe(true)
    executor.dispose()
    expect(item.isConnected).toBe(false)
    const reloaded = new ScriptExecutor(admission)
    try {
      reloaded.setStatus('Sample hook')
      expect(addStatusBarItem).toHaveBeenCalledTimes(2)
      expect(addStatusBarItem.mock.results[1].value).not.toBe(item)
    } finally {
      reloaded.dispose()
    }
  } finally {
    executor.dispose()
    ScriptRuns.destroy()
    config.plugin = previous
    bar.remove()
  }
})
