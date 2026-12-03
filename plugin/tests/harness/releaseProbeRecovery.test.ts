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
  expect(text).toContain('.abele-node-settings-local-dialog [role=status]')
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
