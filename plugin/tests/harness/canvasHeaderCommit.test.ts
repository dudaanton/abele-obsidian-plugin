import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'

it('starts native phone header editing by touch before focusing and commits by blur', async () => {
  const source = readFileSync('tests/e2e/canvasOpening.e2e.test.ts', 'utf8')
  const start = source.indexOf('      // The native phone header')
  const end = source.indexOf('        await renamed(', start)
  expect(start).toBeGreaterThan(0)
  expect(end).toBeGreaterThan(start)
  const title = document.createElement('div')
  title.tabIndex = -1
  document.body.append(title)
  let editing = false
  const commit = vi.fn()
  title.addEventListener('touchstart', () => {
    title.contentEditable = 'true'
  })
  title.addEventListener('focus', () => {
    editing = title.contentEditable === 'true'
  })
  title.addEventListener('blur', () => {
    if (editing) commit(title.textContent)
  })
  try {
    await new Function('title', `return (async () => { ${source.slice(start, end)} })()`)(title)
    expect(commit).toHaveBeenCalledWith('sample-header-renamed')
  } finally {
    title.remove()
  }
})
