import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { NODE_UI_PROBE } from '../helpers/nodeUiProbe'

it.each(
  ['nodeSidebarViews', 'nodePath'].flatMap((file) =>
    [false, true].map((reuse) => ({ file, reuse }))
  )
)(
  'does not read the previous place menu while a node answer is pending in $file (reuse: $reuse)',
  async ({ file, reuse }) => {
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
          const current = reuse ? old : fresh
          current.classList.remove('mod-checked')
          document.body.append(current)
        })
    }
    const dismiss = () => old.remove()
    document.body.addEventListener('keydown', dismiss)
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
      document.body.removeEventListener('keydown', dismiss)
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

it('waits for a menu action to become enabled before consuming it', async () => {
  const trigger = document.createElement('button'),
    item = document.createElement('div')
  item.className = 'menu-item is-disabled'
  item.textContent = 'Attach a worktree'
  trigger.onclick = () => document.body.append(item)
  document.body.append(trigger)
  const until = async (predicate: () => unknown) => {
    for (let i = 0; i < 20; i++) {
      if (predicate()) return
      item.classList.remove('is-disabled')
      await Promise.resolve()
    }
    throw Error('Control missing')
  }
  try {
    await new Function(
      'until',
      'trigger',
      `${NODE_UI_PROBE};return menuUi(()=>trigger,'Attach a worktree',item=>{if(item.classList.contains('is-disabled'))throw Error('Consumed disabled action')})`
    )(until, trigger)
  } finally {
    trigger.remove()
    item.remove()
  }
})

it('names the requested selector and observed menus when a control is missing', async () => {
  const until = async (predicate: () => unknown) => {
    predicate()
    throw Error('UI did not settle')
  }
  const run = new Function(
    'until',
    `${NODE_UI_PROBE};return clickUi(()=>document.querySelector('[data-sample-action]'))`
  )
  await expect(run(until)).rejects.toThrow('data-sample-action')
})
