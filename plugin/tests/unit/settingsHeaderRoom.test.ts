import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { settingsHeaderRoom } from '@/components/settings/settingsHeaderRoom'

describe('the fixed settings header on a phone', () => {
  it('reserves the header room in the pane owner window and gives it back on unmount', () => {
    const parent = document.createElement('div')
    const pane = document.createElement('div')
    const header = document.createElement('div')
    parent.append(pane, header)
    document.body.append(parent)
    let bottom = 91
    parent.getBoundingClientRect = () => ({ top: 0 }) as DOMRect
    header.getBoundingClientRect = () => ({ bottom }) as DOMRect
    try {
      const stop = settingsHeaderRoom(pane, header)
      expect(pane.classList.contains('abele-settings-pane_phone')).toBe(true)
      expect(pane.style.getPropertyValue('--abele-settings-header-room')).toBe('91px')
      const back = document.createElement('button')
      header.append(back)
      back.getBoundingClientRect = () => ({ bottom: 106 }) as DOMRect
      // Absolutely positioned native buttons can extend below the title's own box.
      pane.ownerDocument.defaultView!.dispatchEvent(new Event('resize'))
      expect(pane.style.getPropertyValue('--abele-settings-header-room')).toBe('106px')
      stop()
      expect(pane.classList.contains('abele-settings-pane_phone')).toBe(false)
      expect(pane.style.getPropertyValue('--abele-settings-header-room')).toBe('')
    } finally {
      parent.remove()
    }
  })
})

it.each(['modal-close-button', 'modal-header-button mod-raised clickable-icon'])(
  'reserves space for a protruding %s in the settings shell',
  (cls) => {
    const modal = document.createElement('div')
    modal.className = 'modal'
    const header = document.createElement('div')
    const pane = document.createElement('div')
    const close = document.createElement('button')
    close.className = cls
    close.getBoundingClientRect = () => ({ bottom: 82 }) as DOMRect
    modal.append(header, pane, close)
    const stop = settingsHeaderRoom(pane, header)
    expect(pane.style.getPropertyValue('--abele-settings-header-room')).toBe('82px')
    stop()
  }
)

it.each(['modal-close-button', 'modal-header-button'])(
  'keeps the frameless window controls clear and hides only the duplicate %s',
  (cls) => {
    const css = document.head.appendChild(document.createElement('style'))
    css.textContent = readFileSync('src/modal/shell.css', 'utf8')
    const modal = document.body.appendChild(document.createElement('div'))
    modal.className = 'modal abele-modal abele-modal_full'
    const close = modal.appendChild(document.createElement('button'))
    close.className = cls + ' mod-raised'
    close.style.setProperty('--frame-right-space', '30px')
    close.style.setProperty('--frame-ribbon-right', '5px')
    const copy = modal.appendChild(document.createElement('button'))
    copy.className = 'modal-header-button mod-start mod-raised'
    const confirm = modal.appendChild(document.createElement('button'))
    confirm.className = 'modal-header-button mod-cta mod-raised'
    document.body.classList.add('is-hidden-frameless')
    try {
      expect(getComputedStyle(close).getPropertyValue('margin-inline-end')).toMatch(
        /^(35px|calc\(30px \+ 5px\))$/
      )
      modal.classList.add('abele-modal_footer-dismiss')
      expect(getComputedStyle(close).display).toBe('none')
      expect(getComputedStyle(copy).display).not.toBe('none')
      expect(getComputedStyle(confirm).display).not.toBe('none')
    } finally {
      document.body.classList.remove('is-hidden-frameless')
      modal.remove()
      css.remove()
    }
  }
)
