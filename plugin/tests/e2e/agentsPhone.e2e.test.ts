import { modalMotion } from './helpers/modalMotion'
import { modalDismiss } from './helpers/modalDismiss'
import { describe, expect, it } from 'vitest'
import { evalLong, hasTestApi, isObsidianRunning } from './helpers/obsidianCli'
import { targets } from './helpers/target'
import { shotDir } from './helpers/shots'
const SHOTS = shotDir('abele-phone')
const closeDialog = `
  {
    const modal = pages.querySelector('.abele-agents')?.closest('.modal')
    if (modal) {
      (${modalDismiss})(modal)?.click()
      for (let i = 0; i < 50 && modal.isConnected; i++) await wait(100)
      if (modal.isConnected) throw new Error('Agents dialog did not close')
    }
  }
`

targets('desktop', 'phone')
const available = isObsidianRunning() && hasTestApi()
describe.skipIf(!available)('agents dialog on a narrow screen', () => {
  it('keeps search unfocused and rows within the dialog, with no approval shortcuts', async () => {
    const result = JSON.parse(
      await evalLong(
        `(async () => {
      const wait = ms => new Promise(r => setTimeout(r, ms))
      const pages = window.__e2eHost?.surfaces ?? document
      ${closeDialog}
      window.__abeleTest.openDialog('agents', { agentsState: 'many' })
      try {
        for (let i = 0; i < 50 && !pages.querySelector('.abele-agents'); i++) await wait(100)
        await wait(300)
        const root = pages.querySelector('.abele-agents')
        if (!root) throw new Error('Agents dialog did not open')
        const box = root.getBoundingClientRect()
        const owner = window.__abeleTest.component(root)
        if (!owner) throw new Error('Synthetic agents source is unavailable')
        // Exercise the same retained-request dismissal case as the original fixture.
        owner.props.source.rows.value[0].reasons = owner.props.source.rows.value[0].reasons.map(r => ({ ...r, uncertain: true }))
        await wait(100)
        const rows = [...root.querySelectorAll('.abele-agents__row')]
        // Agent, model, folder and source live in the row's tooltip, not in its text.
        const collapsedDetails = rows.length === 4 && rows.every(e => e.getAttribute('aria-label') && !/Agent:|Folder|Sample helper/.test(e.textContent))
        const buttons = [...root.querySelectorAll('button')]
        const actionLabels = [...root.querySelectorAll('.abele-agents__seen')].map(e => e.getAttribute('aria-label') ?? '')
        if (window.__e2eHost) await window.__e2eHost.shot(${JSON.stringify(`${SHOTS}/agents-real.png`)})
        return {
          searchFocused: root.ownerDocument.activeElement === root.querySelector('input'),
          sections: [...root.querySelectorAll('.abele-fold-heading__text')].map(e => e.textContent),
          rows: rows.length,
          overflow: [...buttons, ...rows].some(e => { const r = e.getBoundingClientRect(); return r.left < box.left - 1 || r.right > box.right + 1 }),
          seen: actionLabels.some(e => e.startsWith('Mark as seen')),
          dismissals: actionLabels.filter(e => e.startsWith('Dismiss')).length,
          approvals: buttons.some(e => /approve|allow/i.test(e.textContent + ' ' + (e.getAttribute('aria-label') ?? ''))),
          namedIcons: buttons.every(e => e.classList.contains('clickable-icon') && e.getAttribute('aria-label') && e.querySelector('svg')),
          touchTargets: !app.isMobile || [...buttons, ...rows].every(e => { const r = e.getBoundingClientRect(); return r.width >= 44 && r.height >= 44 }),
          keyboardRows: rows.length === 4 && rows.every(e => e.getAttribute('role') === 'button' && e.tabIndex === 0),
          collapsedDetails,
        }
      } finally {
        ${closeDialog}
      }
    })()`,
        15000
      )
    ) as {
      searchFocused: boolean
      sections: string[]
      rows: number
      overflow: boolean
      seen: boolean
      dismissals: number
      approvals: boolean
      namedIcons: boolean
      touchTargets: boolean
      keyboardRows: boolean
      collapsedDetails: boolean
    }
    expect(result.searchFocused).toBe(false)
    // The accepted design hides an empty group: this fixture has nobody offline.
    expect(result.sections).toEqual(['Waiting for you', 'Working'])
    expect(result.rows).toBe(4)
    expect(result.overflow).toBe(false)
    expect(result.seen).toBe(true)
    expect(result.dismissals).toBe(3)
    expect(result.approvals).toBe(false)
    expect(result.namedIcons).toBe(true)
    expect(result.touchTargets).toBe(true)
    expect(result.keyboardRows).toBe(true)
    expect(result.collapsedDetails).toBe(true)
  })
  it('sizes an empty list to content rather than reserving the screen height', async () => {
    const result = JSON.parse(
      await evalLong(
        `(async () => {
      const wait = ms => new Promise(r => setTimeout(r, ms))
      const pages = window.__e2eHost?.surfaces ?? document
      ${closeDialog}
      window.__abeleTest.openDialog('agents', { agentsState: 'empty' })
      try {
        for (let i = 0; i < 50 && !pages.querySelector('.abele-agents'); i++) await wait(100)
        const root = pages.querySelector('.abele-agents')
        if (!root) throw new Error('Agents dialog did not open')
        ${modalMotion}
        const box = await modalBounds(root.closest('.modal'))
        const empty = root.querySelectorAll('.abele-agents__empty')
        return { height: box.height, viewport: innerHeight, sections: root.querySelectorAll('section').length, empty: empty.length === 1 ? empty[0].textContent.trim() : empty.length, clipped: root.scrollWidth > root.clientWidth }
      } finally {
        ${closeDialog}
      }
    })()`,
        15000
      )
    ) as {
      height: number
      viewport: number
      sections: number
      empty: string | number
      clipped: boolean
    }
    expect(result.height).toBeGreaterThan(0)
    expect(result.height).toBeLessThan(result.viewport * 0.75)
    // One centred empty state instead of three empty groups.
    expect(result.sections).toBe(0)
    expect(result.empty).toContain('No agents at work')
    expect(result.clipped).toBe(false)
  })
  it('offers twenty explicit close choices without horizontal overflow', async () => {
    const result = JSON.parse(
      await evalLong(
        `(async () => {
      const wait = ms => new Promise(r => setTimeout(r, ms))
      const pages = window.__e2eHost?.surfaces ?? document
      ${closeDialog}
      window.__abeleTest.openDialog('agents-tabs')
      try {
        for (let i = 0; i < 50 && !pages.querySelector('.abele-close-tab'); i++) await wait(100)
        await wait(300)
        // The choice is Obsidian's quick-switcher dialog now; its choices are suggestion rows.
        const root = pages.querySelector('.abele-close-tab')
        if (!root) throw new Error('Tab choice did not open')
        const box = root.getBoundingClientRect()
        const buttons = [...root.querySelectorAll('.suggestion-item')]
        if (window.__e2eHost) await window.__e2eHost.shot(${JSON.stringify(`${SHOTS}/agents-tabs-real.png`)})
        return { choices: buttons.length, overflow: buttons.some(e => { const r = e.getBoundingClientRect(); return r.left < box.left - 1 || r.right > box.right + 1 }) }
      } finally {
        // A quick-switcher dialog has no close button: its backdrop closes it without closing a tab.
        pages.querySelector('.abele-close-tab')?.parentElement?.querySelector('.modal-bg')?.click()
        for (let i = 0; i < 50 && pages.querySelector('.abele-close-tab'); i++) await wait(100)
        if (pages.querySelector('.abele-close-tab')) throw new Error('Tab choice did not close')
        ${closeDialog}
      }
    })()`,
        15000
      )
    ) as { choices: number; overflow: boolean }
    expect(result.choices).toBe(20)
    expect(result.overflow).toBe(false)
  })
})
