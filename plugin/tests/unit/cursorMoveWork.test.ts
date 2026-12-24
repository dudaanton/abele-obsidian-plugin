import { afterEach, expect, it, vi } from 'vitest'
import { EditorState, Text, type Extension } from '@codemirror/state'
import { TFile, editorInfoField, editorLivePreviewField } from 'obsidian'
import { highlightStateField } from '@/editor/HighlightPlugin'
import { taskStateField } from '@/editor/TaskPlugin'
import { galleryExtensions } from '@/editor/GalleryPlugin'
import { useVault } from '../helpers/testEnv'

const SPECIAL = [
  '=={red} warm words==',
  '- [ ] [[Sample task]]',
  '::abele-gallery{height=210}::',
  '![[a.jpg|first]]',
  '![[b.jpg|second]]',
  '',
  'End',
]
const LINES = 20000
const DOC = [...Array.from({ length: LINES }, (_, n) => `Plain line ${n}`), ...SPECIAL].join('\n')

const stateWith = (extension: Extension, doc: string | Text = DOC) => {
  const file = Object.assign(new TFile(), { path: 'Notes/Long.md', basename: 'Long' })
  return EditorState.create({
    doc,
    extensions: [
      editorLivePreviewField.init(() => true),
      editorInfoField.init(() => ({ file })),
      extension,
    ],
  })
}
/** How much of the text is read: lines asked for, and whole texts put together. */
function reads() {
  const line = vi.spyOn(Text.prototype, 'line')
  const whole = [
    vi.spyOn(Text.prototype, 'toString'),
    vi.spyOn(Text.prototype, 'toJSON'),
    vi.spyOn(Text.prototype, 'iter'),
    vi.spyOn(Text.prototype, 'iterLines'),
  ]
  return {
    lines: () => line.mock.calls.length,
    whole: () => whole.reduce((sum, spy) => sum + spy.mock.calls.length, 0),
  }
}
const shape = (state: EditorState, field: typeof taskStateField) => {
  const found: unknown[] = []
  state.field(field).between(0, state.doc.length, (from, to, value) => {
    found.push([from, to, value.spec.class ?? value.spec.widget?.constructor.name])
  })
  return found
}

afterEach(() => vi.restoreAllMocks())

it.each([
  ['highlights', highlightStateField, highlightStateField],
  ['task links', taskStateField, taskStateField],
])('moves the cursor in a long note without reading it again: %s', (_name, extension, field) => {
  useVault([])
  const state = stateWith(extension)
  const count = reads()
  let moved = state
  for (let n = 0; n < 5; n++) moved = moved.update({ selection: { anchor: n * 20 } }).state
  expect(count.lines()).toBeLessThan(20)
  expect(count.whole()).toBe(0)
  for (let n = 1; n <= SPECIAL.length; n++) {
    const inside = moved.update({ selection: { anchor: moved.doc.line(LINES + n).from } }).state
    // The same note read afresh, with the cursor on the same place, looks the same.
    const fresh = stateWith(extension, Text.of(DOC.split('\n'))).update({
      selection: inside.selection,
    }).state
    expect(shape(inside, field)).toEqual(shape(fresh, field))
  }
  const edited = moved.update({ changes: { from: 0, insert: `${SPECIAL[0]}\n${SPECIAL[1]}\n` } })
  expect(shape(edited.state, field).length).toBeGreaterThan(shape(moved, field).length)
})

it('moves the cursor in a long note without looking for its galleries again', () => {
  const state = stateWith(galleryExtensions)
  const count = reads()
  let moved = state
  for (let n = 0; n < 5; n++) moved = moved.update({ selection: { anchor: n * 20 } }).state
  expect(count.lines()).toBeLessThan(50)
  expect(count.whole()).toBe(0)
  const picture = moved.doc.line(LINES + 4)
  const header = moved.doc.line(LINES + 3)
  expect(moved.update({ selection: { anchor: picture.from } }).state.selection.main.head).toBe(
    header.to
  )
})
