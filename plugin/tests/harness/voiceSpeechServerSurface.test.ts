import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'

it('records in the newly opened phone card while an earlier main-page card is closing', async () => {
  const script = readFileSync('tests/e2e/voiceSpeechServer.e2e.test.ts', 'utf8')
  const prelude = script.split('const heldPrelude = `')[1].split('\n`')[0]
  const record = script.split('const record = `')[1].split('\n    `')[0]
  const stale = document.body.appendChild(document.createElement('div'))
  stale.className = 'modal'
  const oldCard = stale.appendChild(document.createElement('div'))
  oldCard.className = 'abele-voice'
  const drawer = document.implementation.createHTMLDocument()
  const finish = drawer.createElement('button')
  finish.setAttribute('aria-label', 'Finish recording')
  const insert = drawer.createElement('button')
  insert.textContent = 'Insert'
  const clicked = vi.fn()
  insert.addEventListener('click', clicked)
  try {
    const run = new Function(
      'document',
      'window',
      'app',
      'navigator',
      'setTimeout',
      'return (async () => {' + prelude + record + '})()'
    )
    await run(
      document,
      {
        __abeleVoiceHeld: {},
        __abeleTest: {
          AbeleConfig: { getInstance: () => ({}) },
          secrets: () => ({}),
          dictate: () => {
            const modal = drawer.body.appendChild(drawer.createElement('div'))
            modal.className = 'modal'
            const card = modal.appendChild(drawer.createElement('div'))
            card.className = 'abele-voice'
            card.append(finish)
            finish.addEventListener('click', () => card.replaceChildren(insert))
          },
        },
        __e2eHost: {
          surfaces: {
            querySelectorAll: (selector: string) =>
              [drawer, document].flatMap((doc) => [...doc.querySelectorAll(selector)]),
          },
        },
      },
      { plugins: { plugins: {} } },
      {},
      (resolve: () => void) => resolve()
    )
    expect(clicked).toHaveBeenCalledOnce()
  } finally {
    stale.remove()
  }
})
