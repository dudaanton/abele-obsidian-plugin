import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

it('halves header and composer side padding while preserving the message inset', () => {
  const chat = readFileSync('src/components/AiChat.vue', 'utf8')
  const input = readFileSync('src/components/chat/input.scss', 'utf8')
  expect(chat).toMatch(
    /\.abele-ai-chat__header\s*\{[^}]*padding: var\(--size-4-1\) calc\(var\(--abele-chat-inset\) \/ 2\)/s
  )
  expect(input).toContain(
    'padding: var(--size-4-2) calc(var(--abele-chat-inset, var(--size-4-4)) / 2)'
  )
  expect(chat).toMatch(
    /\.abele-ai-chat__messages\s*\{[^}]*padding: var\(--size-4-2\) var\(--abele-chat-inset\)/s
  )
  expect(chat).toContain('--abele-chat-inset: calc(var(--p-spacing) * 2)')
  expect(chat).toContain('--abele-chat-inset: var(--size-4-4)')
})

it('keeps the drawer switch focus ring inside the narrower header inset', () => {
  const chat = readFileSync('src/components/AiChat.vue', 'utf8')
  expect(chat).toMatch(
    /\.abele-ai-chat__header > \.abele-drawer-switch\.is-shown\s*\{\s*margin-inline: 0/s
  )
})

it('keeps the host reserved scrollbar gutter out of the editable tap area', () => {
  const input = readFileSync('src/components/chat/input.scss', 'utf8')
  expect(input).toMatch(
    /\.abele-chat-input__editor\s*\{[^}]*\.cm-scroller\s*\{[^}]*scrollbar-gutter: auto/
  )
})

it('includes the bottom spacing of the composer in the editable box', () => {
  const input = readFileSync('src/components/chat/input.scss', 'utf8')
  expect(input).toMatch(/\.cm-content\s*\{[^}]*align-self: stretch/)
  expect(input).toMatch(/\.cm-sizer\s*\{[^}]*--editor-bottom-space: var\(--size-2-2\)/)
})
