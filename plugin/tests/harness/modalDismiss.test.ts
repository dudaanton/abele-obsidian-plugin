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
