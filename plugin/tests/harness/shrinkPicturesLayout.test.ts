import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'

const source = readFileSync('tests/e2e/helpers/shrinkPicturesScenario.ts', 'utf8')
const helpers = source.split('const helpers = `')[1].split('\n`')[0]

it('ignores the measuring select and records layout failures without stopping the scenario', () => {
  const page = document.implementation.createHTMLDocument()
  page.body.innerHTML = `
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
    </div>`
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
