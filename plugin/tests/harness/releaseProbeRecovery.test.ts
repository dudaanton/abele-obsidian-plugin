import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'

const source = (name: string) => readFileSync(`tests/e2e/${name}.e2e.test.ts`, 'utf8')

it('gives each relation probe a fresh folder even after an interrupted run', () => {
  const declaration = source('relationUpdates').match(/ {2}const folder = (.+)/)![1]
  const folder = new Function(`return ${declaration}`)
  expect(folder()).not.toBe(folder())
})

it('authorizes the disposable chat daemon by runtime identity before adding it', () => {
  const text = source('nodeChat')
  expect(text).toContain('nodes.add.__abeleAllowFixture(')
  expect(text.indexOf('nodes.add.__abeleAllowFixture(')).toBeLessThan(
    text.indexOf("fill('Node label'")
  )
  expect(text).toContain("nodeForm?.querySelector('[role=status]')?.textContent ?? null")
  expect(text).toContain('app.setting?.activeTab?.containerEl?.ownerDocument')
})

it('waits for native title editing and delayed filename, display and title convergence', async () => {
  const text = source('slidesLinks')
  const start = text.indexOf('        const renameTitle=')
  expect(start).toBeGreaterThan(-1)
  const helper = text.slice(
    start,
    text.indexOf("        await renameTitle('sample-header-renamed'", start)
  )
  const title = document.createElement('div')
  document.body.append(title)
  const file = { basename: 'sample-deck' }
  let display = 'sample-deck',
    ticks = 0
  const wait = async () => {
    ticks++
    if (ticks === 2) {
      title.contentEditable = 'true'
      title.focus()
    }
    if (ticks === 5) {
      file.basename = 'sample-renamed'
      display = file.basename
    }
  }
  const run = new Function(
    'title',
    'file',
    'view',
    'wait',
    `return (async()=>{${helper};await renameTitle('sample-renamed',()=>{});})()`
  )
  const view = { getDisplayText: () => display }
  try {
    await run(title, file, view, wait)
    expect(ticks).toBeGreaterThanOrEqual(5)
    expect(file.basename).toBe('sample-renamed')
    title.contentEditable = 'false'
    const clock = vi
      .spyOn(Date, 'now')
      .mockImplementationOnce(() => 0)
      .mockReturnValue(16000)
    try {
      await expect(run(title, file, view, wait)).rejects.toThrow(/edit mode/)
    } finally {
      clock.mockRestore()
    }
  } finally {
    title.remove()
  }
})

it('uses a native phone tap to activate the title before choosing its editor', () => {
  const text = source('slidesLinks')
  expect(text).toContain('await window.__e2eHost.tap(')
  expect(text).toContain('if(title.isContentEditable)return title')
  expect(text).toContain('input.value===file.basename')
})

it('commits through a native rename input when the phone header stays read only', async () => {
  const text = source('slidesLinks')
  const start = text.indexOf('        const renameTitle=')
  const helper = text.slice(
    start,
    text.indexOf("        await renameTitle('sample-header-renamed'", start)
  )
  const title = document.createElement('div')
  const modal = document.createElement('div')
  const input = document.createElement('input')
  modal.className = 'modal'
  input.value = 'sample-deck'
  input.getClientRects = () => [{ width: 100 }] as unknown as DOMRectList
  modal.append(input)
  document.body.append(title, modal)
  const file = { basename: 'sample-deck', name: 'sample-deck.md' }
  let ticks = 0
  const wait = async () => {
    if (++ticks === 3) {
      file.basename = 'sample-renamed'
      title.textContent = file.basename
    }
  }
  const run = new Function(
    'title',
    'file',
    'view',
    'wait',
    `return (async()=>{${helper};await renameTitle('sample-renamed',()=>{});})()`
  )
  try {
    await run(title, file, { getDisplayText: () => file.basename }, wait)
    expect(input.value).toBe('sample-renamed')
    expect(ticks).toBe(3)
  } finally {
    title.remove()
    modal.remove()
  }
})
