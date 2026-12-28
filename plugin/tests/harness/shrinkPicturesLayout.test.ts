import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'

const source = readFileSync('tests/e2e/helpers/shrinkPicturesScenario.ts', 'utf8')
const helpers = source.split('const helpers = `')[1].split('\n`')[0]

it('ignores the measuring select and records layout failures without stopping the scenario', () => {
  const page = new DOMParser().parseFromString(
    `
    <div class="abele-shrink-pictures">
      <div class="abele-shrink-filters">
        <div class="abele-shrink-filters__field">
          <span class="abele-shrink-filters__label">File types</span>
          <div class="abele-shrink-filters__control"><label><input type="checkbox">JPEG</label></div>
        </div>
        <div class="abele-shrink-filters__field">
          <label class="abele-shrink-filters__label" for="minimum">Minimum size</label>
          <input class="abele-shrink-filters__control" id="minimum" type="number">
        </div>
        <div class="abele-shrink-filters__field">
          <label class="abele-shrink-filters__label" for="folder">Folder</label>
          <div class="abele-shrink-filters__control">
            <select class="abele-obsidian-dropdown__base" id="folder"></select>
            <select class="is-measuring" aria-hidden="true"></select>
          </div>
        </div>
      </div>
      <div class="abele-found-list__summary">Selected 0 of 2</div>
    </div>`,
    'text/html'
  )
  const layoutIssues: string[] = []
  const browser = {
    __sampleShrink: { layoutIssues },
    getComputedStyle: (el: Element) => ({
      visibility: el.matches('.is-measuring') ? 'hidden' : 'visible',
      display: 'block',
      opacity: '1',
    }),
  }
  const box = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: Element
  ) {
    const top = this.matches('.abele-found-list__summary') ? 30 : 0
    return new DOMRect(0, top, 100, 20)
  })
  try {
    const measure = new Function('window', 'document', helpers + '\nmeasureFilters()')
    measure(browser, page)
    expect(layoutIssues).toEqual([])

    page.getElementById('folder')!.removeAttribute('id')
    page.querySelector('.abele-found-list__summary')!.remove()
    expect(() => measure(browser, page)).not.toThrow()
    expect(layoutIssues).toEqual([
      'Filter control has no visible associated label: Folder',
      'Filter-to-list gap must be under 32 px: null',
    ])
  } finally {
    box.mockRestore()
  }
})

it('waits for the dialog host to release after the close control disappears', async () => {
  const page = new DOMParser().parseFromString(
    '<div data-abele-dialog-host></div><div class="modal"><button class="modal-close-button"></button></div>',
    'text/html'
  )
  const host = page.querySelector('[data-abele-dialog-host]')!
  const modal = page.querySelector('.modal')!
  const browser = { __sampleShrink: { dialog: { host, modal } } }
  page.querySelector('button')!.addEventListener('click', () => modal.remove())
  vi.useFakeTimers()
  try {
    const close = new Function('window', 'document', helpers + '\nreturn close()')
    const closed = vi.fn()
    const pending = close(browser, page).then(closed)
    await vi.advanceTimersByTimeAsync(50)
    expect(modal.isConnected).toBe(false)
    expect(closed).not.toHaveBeenCalled()
    host.remove()
    await vi.advanceTimersByTimeAsync(50)
    await pending
    expect(closed).toHaveBeenCalledOnce()
  } finally {
    vi.useRealTimers()
  }
})
