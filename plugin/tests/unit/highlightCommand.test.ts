/** Colouring a highlight while the note changes behind the list of colours. */
import { afterEach, expect, it, vi } from 'vitest'
import { type Editor, SuggestModal } from 'obsidian'
import { insertHighlight } from '@/commands/highlightCommands'
import { useVault } from '../helpers/testEnv'

afterEach(() => vi.restoreAllMocks())

function noteEditor(text: string, cursor: number) {
  const state = { text, cursor }
  const editor = {
    getValue: () => state.text,
    setValue: (value: string) => (state.text = value),
    getCursor: () => ({ line: 0, ch: state.cursor }),
    setCursor: (at: { ch: number }) => (state.cursor = at.ch),
    posToOffset: (at: { ch: number }) => at.ch,
    offsetToPos: (ch: number) => ({ line: 0, ch }),
    getSelection: () => '',
  }
  return { state, editor: editor as unknown as Editor }
}

const pickBlue = (meanwhile: () => void) =>
  vi.spyOn(SuggestModal.prototype, 'open').mockImplementation(function (
    this: SuggestModal<string>
  ) {
    meanwhile()
    this.selectSuggestion('blue', new KeyboardEvent('keydown'))
  })

it('changes the colour of the highlight the cursor is in', async () => {
  useVault([])
  const { state, editor } = noteEditor('Some =={red} sample== text', 15)
  pickBlue(() => {})
  await insertHighlight(editor)
  expect(state.text).toBe('Some =={blue} sample== text')
})

it('finds the highlight again when text came in above it', async () => {
  useVault([])
  const { state, editor } = noteEditor('Some =={red} sample== text', 15)
  pickBlue(() => {
    state.text = `Added first. ${state.text}`
    state.cursor += 'Added first. '.length
  })
  await insertHighlight(editor)
  expect(state.text).toBe('Added first. Some =={blue} sample== text')
})
