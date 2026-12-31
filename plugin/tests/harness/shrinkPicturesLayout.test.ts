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
          <div class="abele-shrink-filters__control"><label><input type="checkbox">JPEG</label><label><input type="checkbox" id="png">PNG</label></div>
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
  let pngOffset = 0
  let folderLabelOffset = 0
  const box = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: Element
  ) {
    if (this.matches('.abele-found-list__summary')) return new DOMRect(0, 60, 100, 20)
    if (this.matches('.abele-shrink-filters, .abele-shrink-filters__field'))
      return new DOMRect(0, 0, 100, 50)
    if (this.matches('.abele-shrink-filters__control:has(select)'))
      return new DOMRect(0, 16, 100, 38)
    if (this.matches('.abele-shrink-filters__label'))
      return new DOMRect(0, this.matches('[for="folder"]') ? folderLabelOffset : 0, 100, 16)
    if (this.matches('input[type="checkbox"]'))
      return new DOMRect(0, 26 + (this.id === 'png' ? pngOffset : 0), 16, 16)
    return new DOMRect(0, 19, 100, 30)
  })
  try {
    const measure = new Function('window', 'document', helpers + '\nmeasureFilters()')
    measure(browser, page)
    expect(layoutIssues).toEqual([])

    pngOffset = 3
    folderLabelOffset = 3
    measure(browser, page)
    expect(layoutIssues).toEqual([
      'Filter labels or controls are misaligned by more than 2 px. Label bottoms: File types=16.00, Minimum size=16.00, Folder=19.00 px. Control centres: JPEG=34.00, PNG=37.00, Minimum size=34.00, Folder=34.00 px.',
    ])
    layoutIssues.length = 0
    pngOffset = 0
    folderLabelOffset = 0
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

it('follows command content and its host into the owning phone document', async () => {
  const drawer = document.implementation.createHTMLDocument()
  const main = document.implementation.createHTMLDocument()
  const browser = {
    __sampleShrink: {},
    __e2eHost: {
      surfaces: {
        pages: () => [drawer, main],
        querySelectorAll: (selector: string) =>
          [drawer, main].flatMap((doc) => [...doc.querySelectorAll(selector)]),
      },
    },
  }
  const app = {
    vault: { getFiles: () => [] },
    workspace: {},
    commands: {
      executeCommandById: () => {
        const host = drawer.createElement('div')
        host.dataset.abeleDialogHost = ''
        const modal = drawer.createElement('div')
        modal.className = 'modal'
        modal.appendChild(drawer.createElement('div')).className = 'sample-content'
        drawer.body.append(host, modal)
        return true
      },
    },
  }
  const open = new Function(
    'window',
    'document',
    'app',
    'Date',
    helpers + "\nreturn openDialog('sample:open', '.sample-content')"
  )
  let clock = 0
  await open(browser, main, app, { now: () => (clock++ < 2 ? 0 : 60001) })
  expect(browser.__sampleShrink).toMatchObject({
    dialog: {
      modal: drawer.querySelector('.modal'),
      host: drawer.querySelector('[data-abele-dialog-host]'),
    },
  })
})
