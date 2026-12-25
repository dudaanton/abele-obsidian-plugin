import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import { modalMotion } from '../e2e/helpers/modalMotion'
import { recipientLayoutProbe } from '../helpers/keyDestinationLayoutProbe'

afterEach(() => {
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

function movingSheet() {
  const modal = document.body.appendChild(document.createElement('div'))
  modal.className = 'modal mod-lg'
  modal.style.transform = 'translateY(400px)'
  modal.getAnimations = () => []
  let frames = 0
  vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((callback) => {
    const frame = ++frames
    if (frame === 5) modal.style.transform = ''
    queueMicrotask(() => callback(frame * 16))
    return frame
  })
  return modal
}

it('allocates a different bounded chat path when a previous run left its fixture', () => {
  const source = readFileSync('tests/e2e/chatEarlierMessages.e2e.test.ts', 'utf8')
  const declaration = source.match(/^\s*const path = .*sample-bidirectional-scroll.*$/m)?.[0]
  expect(declaration).toBeDefined()
  const path = new Function('return (() => {' + declaration + '; return path})()')
  expect(path()).not.toBe(path())
})

it('measures the first Stop only after the opening sheet settles', async () => {
  const source = readFileSync('tests/e2e/backgroundCommands.e2e.test.ts', 'utf8')
  const start = source.indexOf('        const modal=one', source.indexOf('if(${layout'))
  const check = source.slice(start, source.indexOf('\n      }', start))
  const modal = movingSheet()
  const stop = modal.appendChild(document.createElement('button'))
  stop.setAttribute('aria-label', 'Stop this task')
  stop.getBoundingClientRect = () =>
    new DOMRect(10, modal.style.transform ? window.innerHeight + 20 : 100, 24, 24)
  const run = new Function('one', modalMotion + 'return (async () => {' + check + '})()')
  await expect(run(() => modal)).resolves.toBeUndefined()
  stop.getBoundingClientRect = () => new DOMRect(10, window.innerHeight + 20, 24, 24)
  await expect(run(() => modal)).rejects.toThrow('Stop is outside the visible phone viewport')
})

it('scrolls the first recipient row after the native opening translation', async () => {
  const modal = movingSheet()
  const fixture = new DOMParser().parseFromString(
    `
    <div class="abele-modal__body">
      <select aria-label="Saved key"><option value="new">New</option></select>
      <input aria-label="Recipient address"><input aria-label="New key name"><input aria-label="New key value">
      <h3>Sample keys</h3><div class="setting-item"><button>Sample action</button></div>
    </div>
    <div class="abele-modal__footer"><p>Sample summary</p><button>Sample save</button></div>
  `,
    'text/html'
  )
  modal.append(...fixture.body.children)
  const body = modal.querySelector<HTMLElement>('.abele-modal__body')!
  const row = body.querySelector<HTMLElement>('.setting-item')!
  const scroll = vi.fn(() => expect(modal.style.transform).toBe(''))
  row.scrollIntoView = scroll
  modal.querySelector<HTMLElement>('.abele-modal__footer')!.scrollIntoView = () => {}
  const actions = new Function(recipientLayoutProbe + 'return recipientActions')()
  await actions(modal)
  expect(scroll).toHaveBeenCalledOnce()
})

it('measures key approval buttons after opening and still detects clipped buttons', async () => {
  const source = readFileSync('tests/e2e/rememberKeyApproval.e2e.test.ts', 'utf8')
  const opened = source.indexOf('          if (modal === first())')
  const start = source.indexOf('\n', opened)
  const check = source.slice(start, source.indexOf('          const text =', start))
  const modal = movingSheet()
  const button = modal.appendChild(document.createElement('button'))
  button.textContent = 'Cancel'
  button.getBoundingClientRect = () =>
    new DOMRect(10, modal.style.transform ? window.innerHeight + 20 : 100, 24, 24)
  const run = new Function(
    'modal',
    modalMotion + 'return (async () => {' + check + '; return outside})()'
  )
  await expect(run(modal)).resolves.toEqual([])
  button.getBoundingClientRect = () => new DOMRect(10, window.innerHeight + 20, 24, 24)
  await expect(run(modal)).resolves.toEqual(['Cancel'])
})
