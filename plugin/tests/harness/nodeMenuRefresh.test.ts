import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { NODE_UI_PROBE } from '../helpers/nodeUiProbe'

it.each(['nodeSidebarViews', 'nodePath'])(
  'does not read the previous place menu while a node answer is pending in %s',
  async (file) => {
    const source = readFileSync(`tests/e2e/${file}.e2e.test.ts`, 'utf8')
    const definition = source
      .match(/const placeMenu=async[\s\S]*?;const (?:suggestion|nodeMenu)=/)![0]
      .replace(/;const (?:suggestion|nodeMenu)=$/, '')
    const old = document.createElement('div')
    old.className = 'menu-item mod-checked'
    old.textContent = 'Browse external workspaces'
    document.body.append(old)
    const fresh = old.cloneNode(true) as HTMLElement
    fresh.classList.remove('mod-checked')
    const trigger = document.createElement('button')
    document.body.append(trigger)
    trigger.onclick = () => {
      void Promise.resolve()
        .then(() => Promise.resolve())
        .then(() => {
          old.remove()
          document.body.append(fresh)
        })
    }
    const until = async (predicate: () => unknown) => {
      for (let i = 0; i < 20; i++) {
        const value = predicate()
        if (value) return value
        await Promise.resolve()
      }
      throw Error('UI did not settle')
    }
    try {
      let checked: boolean | undefined
      const result = await new Function(
        'until',
        'visible',
        'drawer',
        'nodeControls',
        'closeMenu',
        'menuItem',
        `${NODE_UI_PROBE};${definition};return placeMenu('Browse external workspaces',item=>item.classList.contains('mod-checked'))`
      )(
        until,
        () => trigger,
        async () => {},
        async () => {},
        async () => {},
        () => document.querySelector('.menu-item')
      )
      checked = typeof result === 'boolean' ? result : result.classList.contains('mod-checked')
      expect(checked).toBe(false)
    } finally {
      old.remove()
      fresh.remove()
      trigger.remove()
    }
  }
)

it('waits for a replacement control and clicks only its enabled connected instance', async () => {
  let clicked = 0
  const old = document.createElement('button'),
    fresh = document.createElement('button')
  document.body.append(fresh)
  fresh.disabled = true
  fresh.onclick = () => clicked++
  let polls = 0
  const until = async (predicate: () => unknown) => {
    for (let i = 0; i < 10; i++) {
      polls++
      if (predicate()) return
      fresh.disabled = false
      await Promise.resolve()
    }
    throw Error('Control missing')
  }
  try {
    await new Function('until', 'find', `${NODE_UI_PROBE};return clickUi(find)`)(until, () =>
      polls === 1 ? old : fresh
    )
    expect(clicked).toBe(1)
  } finally {
    fresh.remove()
  }
})
