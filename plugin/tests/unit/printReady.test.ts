import { beforeEach, expect, it, vi } from 'vitest'
import { printReady, trackPrintTask } from '@/markdown/printReady'
import { useVault } from '../helpers/testEnv'

beforeEach(() => {
  useVault([])
})

it('waits for a late external preview before decoding images', async () => {
  const root = document.body.createDiv('print')
  const card = root.createSpan('abele-external-embed_card')
  const decoded = vi.fn(async () => {})
  try {
    const ready = printReady(root)
    await Promise.resolve()
    await Promise.resolve()
    const image = document.createElement('img')
    image.decode = decoded
    card.replaceWith(image)
    await ready
    expect(decoded).toHaveBeenCalledOnce()
  } finally {
    root.remove()
  }
})

it('keeps the external card available for the file-link fallback at the preview deadline', async () => {
  vi.useFakeTimers()
  const root = document.body.createDiv('print')
  const card = root.createSpan('abele-external-embed_card')
  try {
    const ready = printReady(root)
    await vi.advanceTimersByTimeAsync(1000)
    await ready
    expect(root.contains(card)).toBe(true)
  } finally {
    root.remove()
    vi.useRealTimers()
  }
})

it('waits for mount-microtask work and nested asynchronous render work before decoding images', async () => {
  const root = document.body.appendChild(document.createElement('div'))
  root.className = 'print'
  let finish: () => void = () => {}
  let decoded = false
  const delayed = new Promise<void>((resolve) => {
    finish = resolve
  })
  queueMicrotask(() =>
    trackPrintTask(
      root,
      delayed.then(() => {
        trackPrintTask(
          root,
          Promise.resolve().then(() => {
            const image = root.appendChild(document.createElement('img'))
            image.decode = async () => {
              decoded = true
            }
          })
        )
      })
    )
  )
  let ready = false
  const task = printReady(root).then(() => {
    ready = true
  })
  await Promise.resolve()
  expect(ready).toBe(false)
  finish()
  await task
  expect(decoded).toBe(true)
  expect(root.querySelector('img')?.loading).toBe('eager')
  root.remove()
})

it('prints an explicit image fallback when decoding fails', async () => {
  const root = document.body.appendChild(document.createElement('div'))
  root.className = 'print'
  const image = root.appendChild(document.createElement('img'))
  image.alt = 'Sample missing picture'
  image.decode = async () => {
    throw new Error('Unavailable')
  }
  await printReady(root)
  expect(root.querySelector('img')).toBeNull()
  expect(root.textContent).toContain('Sample missing picture')
  root.remove()
})

it('continues decoding after a render task rejects', async () => {
  const root = document.body.appendChild(document.createElement('div'))
  root.className = 'print'
  const image = root.appendChild(document.createElement('img'))
  image.decode = async () => {}
  trackPrintTask(root, Promise.reject(new Error('Sample render failed')))
  try {
    await printReady(root)
    expect(image.loading).toBe('eager')
  } finally {
    root.remove()
  }
})

it('continues decoding when a render task never settles', async () => {
  vi.useFakeTimers()
  const root = document.body.appendChild(document.createElement('div'))
  root.className = 'print'
  const image = root.appendChild(document.createElement('img'))
  image.decode = async () => {}
  trackPrintTask(root, new Promise(() => {}))
  try {
    const ready = printReady(root)
    await vi.advanceTimersByTimeAsync(15_000)
    await ready
    expect(image.loading).toBe('eager')
  } finally {
    root.remove()
    vi.useRealTimers()
  }
})

it('settles an owned print promise even when rendering rejects', async () => {
  const { settlePrintProcessor } = await import('@/markdown/printReady')
  await expect(
    settlePrintProcessor(document.body, Promise.reject(new Error('sample')))
  ).resolves.toBeUndefined()
})
