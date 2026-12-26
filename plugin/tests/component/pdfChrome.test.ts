import { beforeEach, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { mount } from '@vue/test-utils'
// Compile the lazy chrome modules during collection, outside the render assertions'
// timeout. The runtime still exercises printNoteChrome's imports and real components.
import { Header } from '@/entities/Header'
import '@/entities/Footer'
import '@/components/Header.vue'
import '@/components/Footer.vue'
import type { MarkdownPostProcessorContext } from 'obsidian'
import { printNoteChrome } from '@/markdown/printNoteChrome'
import { PRINT_MODE } from '@/markdown/printMode'
import { usePagedList } from '@/composables/usePagedList'
import { useFooterFold } from '@/composables/useFooterFold'
import {
  useFooterLogsView,
  useFooterTasksView,
  useFooterTimeline,
} from '@/composables/useFooterView'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_SETTINGS } from '@/services/settingsShape'
import { collectEntries, buildPayload, applyEntries } from '@/transfer/entries'
import { configureAbele, useVault } from '../helpers/testEnv'

beforeEach(() => {
  const { vault } = useVault([{ path: 'Sample.md', frontmatter: {} }])
  Object.assign(vault, { getName: () => 'Sample vault' })
  configureAbele()
  AbeleConfig.getInstance().headerButtons = []
  AbeleConfig.getInstance().timeTrackableNoteTypes = []
  AbeleConfig.getInstance().ai = { ...DEFAULT_SETTINGS.ai! }
  document.body.replaceChildren()
})

it('omits note chrome by default and includes it only when requested', async () => {
  expect(DEFAULT_SETTINGS.pdfIncludeHeaderFooter).toBe(false)
  const root = document.body.appendChild(document.createElement('div'))
  root.className = 'print'
  root.innerHTML =
    '<div class="markdown-rendered"><p>Body</p><span class="internal-embed" src="sample.bin"></span></div>'
  const el = root.firstElementChild as HTMLElement
  const children: { unload(): void }[] = []
  const ctx = {
    sourcePath: 'Sample.md',
    addChild(child: { load(): void; unload(): void }) {
      child.load()
      children.push(child)
    },
  } as unknown as MarkdownPostProcessorContext
  AbeleConfig.getInstance().pdfIncludeHeaderFooter = false
  await printNoteChrome(el, ctx)
  expect(el.querySelector('.abele-print-chrome')).toBeNull()
  expect(el.querySelector('a.abele-print-attachment')?.textContent).toBe('sample.bin')
  const included = root.appendChild(document.createElement('div'))
  included.className = 'markdown-rendered'
  included.textContent = 'Body'
  AbeleConfig.getInstance().pdfIncludeHeaderFooter = true
  try {
    await printNoteChrome(included, ctx)
    expect(included.querySelectorAll('.abele-print-chrome')).toHaveLength(2)
    expect(included.textContent).toContain('Body')
  } finally {
    children.forEach((child) => child.unload())
  }
})

it('prints all footer rows without restoring folds or waiting for visibility', () => {
  const wrapper = mount(
    defineComponent({
      setup() {
        const pages = usePagedList(() => Array.from({ length: 125 }, (_, i) => i))
        const fold = useFooterFold('backlinks')
        expect(useFooterLogsView().initial).toBe(false)
        expect(useFooterTasksView().available).toBe(false)
        expect(useFooterTimeline().overdueOpen).toBe(true)
        return () =>
          h('div', `${pages.visible.value.length}:${pages.hasMore.value}:${fold.collapsed.value}`)
      },
    }),
    { global: { provide: { [PRINT_MODE as symbol]: true } } }
  )
  expect(wrapper.text()).toBe('125:false:false')
  wrapper.unmount()
})

it.each(['fails', 'stalls'])(
  'finishes body preparation when loading optional chrome %s',
  async (outcome) => {
    vi.useFakeTimers()
    let release = () => {}
    let started = () => {}
    const loading = new Promise<void>((resolve) => {
      started = resolve
    })
    const load = vi.spyOn(Header.prototype, 'load').mockImplementation(async () => {
      started()
      if (outcome === 'fails') throw new Error('Sample header failed')
      await new Promise<void>((resolve) => {
        release = resolve
      })
    })
    const root = document.body.createDiv('print')
    const el = root.createDiv('markdown-rendered')
    const attachment = el.createSpan('internal-embed')
    attachment.setAttribute('src', 'sample.bin')
    const children: { unload(): void }[] = []
    const ctx = {
      sourcePath: 'Sample.md',
      addChild(child: { unload(): void }) {
        children.push(child)
      },
    } as unknown as MarkdownPostProcessorContext
    AbeleConfig.getInstance().pdfIncludeHeaderFooter = true
    try {
      const printed = printNoteChrome(el, ctx)
      await loading
      await vi.advanceTimersByTimeAsync(15_000)
      await printed
      expect(el.querySelector('a.abele-print-attachment')?.textContent).toBe('sample.bin')
      release()
      await vi.advanceTimersByTimeAsync(0)
      expect(el.querySelector('.abele-print-chrome')).toBeNull()
    } finally {
      load.mockRestore()
      vi.useRealTimers()
      children.forEach((child) => child.unload())
      root.remove()
    }
  }
)

it('includes task metadata as static text using configured property names', async () => {
  const { vault } = useVault([
    {
      path: 'Sample.md',
      frontmatter: { type: 'task', date: '2025-01-02', rank: 'high', tags: ['sample'] },
    },
  ])
  Object.assign(vault, { getName: () => 'Sample vault' })
  const config = AbeleConfig.getInstance()
  config.pdfIncludeHeaderFooter = true
  config.taskPriorityProperty = 'rank'
  config.taskLabelProperty = 'tags'
  const root = document.body.appendChild(document.createElement('div'))
  root.className = 'print'
  const el = root.appendChild(document.createElement('div'))
  el.className = 'markdown-rendered'
  const children: { unload(): void }[] = []
  const ctx = {
    sourcePath: 'Sample.md',
    addChild(child: { load(): void; unload(): void }) {
      child.load()
      children.push(child)
    },
  } as unknown as MarkdownPostProcessorContext
  try {
    await printNoteChrome(el, ctx)
    const header = el.querySelector('.abele-print-header')!
    for (const value of ['2025-01-02', 'rank', 'high', 'tags', 'sample'])
      expect(header.textContent).toContain(value)
    expect(header.querySelector('button, input')).toBeNull()
  } finally {
    children.forEach((child) => child.unload())
    root.remove()
  }
})

it('transfers the PDF preference with other settings', () => {
  const settings = { ...DEFAULT_SETTINGS, pdfIncludeHeaderFooter: true }
  const entries = collectEntries(settings).filter((entry) => entry.section === 'other')
  const payload = buildPayload(entries, null)
  expect(applyEntries(payload.entries, { ...DEFAULT_SETTINGS }).pdfIncludeHeaderFooter).toBe(true)
})
