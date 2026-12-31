/**
 * The plugin loading while a note is already in a second window, as after an update: the host
 * says `window-open` only for windows opened later, so what listens per window has to look for
 * the open ones itself.
 */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Plugin } from 'obsidian'
import { inEveryWindow } from '@/helpers/windowDocuments'
import { registerLineLinks } from '@/lineLinks/register'
import { useVault } from '../helpers/testEnv'

type Opened = (root: unknown, win: { document: Document }) => void

let second: Document
let opened: Opened[]
let app: Record<string, unknown>
let cleanups: (() => void)[]

beforeEach(() => {
  second = document.implementation.createHTMLDocument('second window')
  opened = []
  cleanups = []
  app = useVault([{ path: 'Projects/Sample.md', content: 'one\ntwo\nthree' }]) as unknown as Record<
    string,
    unknown
  >
  app.workspace = {
    getLeavesOfType: () => [],
    getActiveFile: () => null,
    getLeaf: vi.fn(() => ({ openFile: async () => {}, view: {} })),
    iterateAllLeaves: (each: (leaf: unknown) => unknown) => {
      for (const doc of [document, second, second])
        if (each({ view: { containerEl: doc.createElement('div') } })) return
      // A leaf whose view is not made yet.
      each({})
    },
    on: (name: string, cb: Opened) => {
      if (name === 'window-open') opened.push(cb)
      return {}
    },
  }
})
afterEach(() => {
  cleanups.forEach((stop) => stop())
  document.body.replaceChildren()
})

const plugin = () =>
  ({
    app,
    registerEvent: () => {},
    addCommand: () => {},
    registerDomEvent: (
      doc: Document,
      type: string,
      cb: EventListener,
      options?: AddEventListenerOptions
    ) => {
      doc.addEventListener(type, cb, options)
      cleanups.push(() => doc.removeEventListener(type, cb, options))
    },
  }) as unknown as Plugin

it('reaches the main window, each open one and each opened later, once', () => {
  const seen: Document[] = []
  inEveryWindow(plugin(), (doc) => seen.push(doc))
  expect(seen).toEqual([document, second])
  const third = document.implementation.createHTMLDocument('third window')
  for (const doc of [third, second, third]) opened.forEach((tell) => tell({}, { document: doc }))
  expect(seen).toEqual([document, second, third])
})

it('opens a link to a line clicked in a window that was open before the plugin loaded', () => {
  registerLineLinks(plugin())
  const leaf = second.body.appendChild(second.createElement('div'))
  leaf.className = 'workspace-leaf-content'
  const note = leaf.appendChild(second.createElement('div'))
  note.className = 'markdown-reading-view'
  const link = note.appendChild(second.createElement('a'))
  link.className = 'internal-link'
  link.setAttribute('data-href', 'Projects/Sample#L2')
  const click = new MouseEvent('click', { bubbles: true, cancelable: true })
  link.dispatchEvent(click)
  expect(click.defaultPrevented).toBe(true)
})

it('leaves no listener that hears only of windows opened later', () => {
  const root = path.resolve(__dirname, '../../src')
  const listening = readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.(ts|vue)$/.test(file))
    .filter((file) => {
      const source = readFileSync(path.join(root, file), 'utf8')
      return (
        /\.on\(\s*'window-open'/.test(source) &&
        !/\b(openDocuments|iterateAllLeaves)\b/.test(source)
      )
    })
  expect(listening).toEqual([])
})
