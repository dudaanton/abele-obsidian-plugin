import { expect, it } from 'vitest'
import { compileString } from 'sass-embedded'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import 'obsidian'
import { drawReadingGuides } from '@/codeIndent/readingGuides'

it('removes reading layout effects immediately while retaining rows across off/on toggles', () => {
  const style = document.createElement('style')
  style.textContent = compileString(
    readFileSync(resolve(__dirname, '../../src/codeIndent/indentGuides.scss'), 'utf8')
  ).css
  const root = document.createElement('div')
  root.className = 'markdown-rendered'
  const pre = document.createElement('pre'),
    code = document.createElement('code')
  code.textContent = 'root\n  nested\n'
  pre.append(code)
  root.append(pre)
  document.head.append(style)
  document.body.append(root)
  drawReadingGuides(code, 4)
  const row = code.children[1] as HTMLElement
  try {
    document.body.classList.add('abele-show-code-guides')
    expect(getComputedStyle(row).textIndent).toContain('-1')
    document.body.classList.remove('abele-show-code-guides')
    expect(getComputedStyle(row).textIndent).not.toContain('-1')
    expect(getComputedStyle(row).display).not.toBe('block')
    document.body.classList.add('abele-show-code-guides')
    expect(getComputedStyle(row).textIndent).toContain('-1')
    expect(code.children[1]).toBe(row)
    expect(code.textContent).toBe('root\n  nested\n')
  } finally {
    document.body.classList.remove('abele-show-code-guides')
    style.remove()
    root.remove()
  }
})

it('applies hanging padding together with text indent over native code-block padding', () => {
  const style = document.createElement('style')
  const guideScss = readFileSync(
    resolve(__dirname, '../../src/codeIndent/indentGuides.scss'),
    'utf8'
  )
  style.textContent = `.markdown-source-view.mod-cm6 .cm-line.HyperMD-codeblock:not(.HyperMD-list-line) { padding-inline-start: 16px; }\n${compileString(guideScss).css}`
  const editor = document.createElement('div')
  editor.className = 'markdown-source-view mod-cm6'
  const content = document.createElement('div')
  const cm = document.createElement('div')
  cm.className = 'cm-editor'
  content.className = 'cm-content'
  const row = document.createElement('div')
  row.className = 'cm-line HyperMD-codeblock HyperMD-codeblock-bg abele-code-guides'
  row.style.cssText = '--abele-guide-depth: 2; --abele-guide-step: 8px; --abele-guide-inset: 16px'
  content.append(row)
  cm.append(content)
  editor.append(cm)
  document.head.append(style)
  document.body.append(editor)
  try {
    expect(getComputedStyle(row).paddingInlineStart).not.toBe('16px')
    expect(getComputedStyle(row).paddingInlineStart).toContain('2 * 8px')
    expect(getComputedStyle(row).textIndent).toContain('-1 * 2 * 8px')
    // The first measurement already sees decorated lines.
    row.style.removeProperty('--abele-guide-inset')
    row.style.setProperty('--size-4-4', '16px')
    row.style.setProperty('--code-padding-x', '20px')
    expect(getComputedStyle(row).paddingInlineStart).toContain('20px')
    row.style.removeProperty('--code-padding-x')
    expect(getComputedStyle(row).paddingInlineStart).toContain('16px')
  } finally {
    style.remove()
    editor.remove()
  }
})
