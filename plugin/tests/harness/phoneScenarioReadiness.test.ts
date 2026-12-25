import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import { modalMotion } from '../e2e/helpers/modalMotion'
import { recipientLayoutProbe } from '../helpers/keyDestinationLayoutProbe'
import { securityDialogScript } from '../helpers/securityDialogProbe'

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

it('measures security footer movement after the sheet settles', async () => {
  const modal = movingSheet()
  modal.classList.add('abele-modal')
  modal.dataset.abeleFixture = 'sample-security'
  modal.remove()
  const body = modal.appendChild(document.createElement('div'))
  body.className = 'abele-modal__body'
  Object.assign(body, {
    createEl: (tag: string, options: { text: string }) =>
      body.appendChild(Object.assign(document.createElement(tag), { textContent: options.text })),
  })
  Object.defineProperty(body, 'scrollHeight', { value: 1000 })
  const footer = modal.appendChild(document.createElement('div'))
  footer.className = 'abele-modal__footer'
  footer.getBoundingClientRect = () => {
    expect(modal.style.transform).toBe('')
    return new DOMRect(0, 100, 100, 30)
  }
  footer.appendChild(document.createElement('button')).getBoundingClientRect = () =>
    new DOMRect(0, 100, 60, 30)
  let complete!: () => void
  const completion = new Promise<void>((resolve) => {
    complete = resolve
  })
  const close = modal.appendChild(document.createElement('button'))
  close.className = 'modal-close-button'
  close.onclick = () => {
    modal.remove()
    complete()
  }
  const host = {
    __abeleTest: {
      AbeleConfig: { getInstance: () => ({}) },
      openDialog: () => {
        document.body.append(modal)
        return completion
      },
    },
    __e2eHost: {
      shot: vi.fn(async () => {
        expect(modal.style.transform).toBe('')
        return 'sample.png'
      }),
    },
  }
  const run = new Function(
    'window',
    'app',
    'return ' + securityDialogScript('sample-security', 'sample.png')
  )
  await expect(run(host, { loadLocalStorage: () => undefined })).resolves.toMatchObject({
    footerMoved: 0,
    scrolled: true,
  })
})

it('captures the saved-key request after its footer renders and the sheet settles', async () => {
  const source = readFileSync('tests/e2e/keyDestinationLayout.e2e.test.ts', 'utf8')
  const start = source.indexOf('    const request = modal = await openRecipient')
  const end = source.indexOf('  } catch', start)
  const modal = movingSheet()
  modal.dataset.abeleFixture = 'saved-key-request'
  const footer = modal.appendChild(document.createElement('div'))
  footer.className = 'abele-modal__footer'
  queueMicrotask(() => {
    footer.appendChild(document.createElement('button')).textContent = 'Sample action'
  })
  const shot = vi.fn(() => expect(modal.style.transform).toBe(''))
  const report = {}
  const run = new Function(
    'report',
    'shot',
    recipientLayoutProbe +
      'return (async () => {let modal, priorRequest, openingError;' +
      source.slice(start, end) +
      '})()'
  )
  await run(report, shot)
  expect(report).toMatchObject({ savedPinnedActions: ['Sample action'] })
  expect(shot).toHaveBeenCalledWith('saved-request')
})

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
