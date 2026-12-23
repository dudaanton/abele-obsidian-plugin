import { expect, it, vi } from 'vitest'
import { modalDismiss } from '../e2e/helpers/modalDismiss'

it.each([
  'modal-close-button',
  'modal-header-button mod-raised clickable-icon',
  'modal-header-button mod-start',
])('clicks the visible %s without activating other header actions', (cls) => {
  const modal = document.createElement('div')
  document.body.append(modal)
  const add = (name: string, icon?: string) => {
    const button = modal.appendChild(document.createElement('button'))
    button.className = name
    if (icon)
      button
        .appendChild(document.createElementNS('http://www.w3.org/2000/svg', 'svg'))
        .classList.add(icon)
    return button
  }
  add('modal-header-button mod-start', 'lucide-copy')
  add('modal-header-button mod-cta')
  add('modal-header-button mod-done')
  add('modal-close-button').style.visibility = 'hidden'
  add(cls, 'lucide-x')
  const close = vi.fn()
  modal.lastElementChild!.addEventListener('click', close)
  try {
    const find = new Function('return (' + modalDismiss.toString() + ')')()
    expect(find(modal, true)).toEqual([modal.lastElementChild])
    find(modal).click()
    expect(close).toHaveBeenCalledOnce()
  } finally {
    modal.remove()
  }
})

it.each(['Close', 'Cancel'])('uses the footer %s action and fails if unavailable', (label) => {
  const modal = document.createElement('div')
  modal.className = 'modal abele-modal_footer-dismiss'
  const header = modal.appendChild(document.createElement('button'))
  header.className = 'modal-close-button'
  header.hidden = true
  const footer = modal.appendChild(document.createElement('div'))
  footer.className = 'abele-modal__footer'
  footer.appendChild(document.createElement('button')).textContent = 'Clear'
  const cancel = footer.appendChild(document.createElement('button'))
  cancel.appendChild(document.createElement('span')).textContent = label
  const restore = footer.appendChild(document.createElement('button'))
  restore.className = 'mod-warning'
  restore.textContent = 'Restore files'
  document.body.append(modal)
  try {
    const find = new Function('return (' + modalDismiss.toString() + ')')()
    const close = vi.fn()
    cancel.onclick = close
    expect(find(document, true)).toContain(cancel)
    find(modal).click()
    expect(close).toHaveBeenCalledOnce()
    cancel.disabled = true
    expect(() => find(modal)).toThrow(/dismiss/i)
    cancel.remove()
    expect(() => find(document, true)).toThrow(/dismiss/i)
  } finally {
    modal.remove()
  }
})

it('identifies translated cancellation alongside another neutral action', () => {
  const modal = document.createElement('div')
  modal.className = 'abele-modal_footer-dismiss'
  const footer = modal.appendChild(document.createElement('div'))
  footer.className = 'abele-modal__footer'
  footer.appendChild(document.createElement('button')).textContent = 'Reset'
  const cancel = footer.appendChild(document.createElement('button'))
  cancel.dataset.abeleDismiss = ''
  cancel.textContent = '⟦Cancel⟧'
  document.body.append(modal)
  try {
    expect(modalDismiss(modal)).toBe(modal.querySelector('[data-abele-dismiss]'))
  } finally {
    modal.remove()
  }
})

it('ignores a closing sheet after its footer has unmounted', () => {
  const root = document.createElement('div')
  const container = root.appendChild(document.createElement('div'))
  container.className = 'modal-container is-closing'
  container.appendChild(document.createElement('div')).className =
    'modal abele-modal_footer-dismiss'
  expect(modalDismiss(root, true)).toEqual([])
})

it('accepts a marked accent exit on a finished report without choosing an unmarked action', () => {
  const root = document.createElement('div')
  const modal = root.appendChild(document.createElement('div'))
  modal.className = 'abele-modal_footer-dismiss'
  const footer = modal.appendChild(document.createElement('div'))
  footer.className = 'abele-modal__footer'
  const save = footer.appendChild(document.createElement('button'))
  save.className = 'mod-cta'
  save.textContent = 'Save'
  const done = footer.appendChild(document.createElement('button'))
  done.className = 'mod-cta'
  done.dataset.abeleDismiss = ''
  done.textContent = 'Done'
  expect(() => modalDismiss(root)).toThrow(/dismiss/i)
  document.body.append(root)
  try {
    expect(modalDismiss(root)).toBe(root.querySelector('[data-abele-dismiss]'))
    root.querySelector('[data-abele-dismiss]')?.remove()
    expect(() => modalDismiss(root)).toThrow(/dismiss/i)
  } finally {
    root.remove()
  }
})
