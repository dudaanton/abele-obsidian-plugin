/**
 * The trace the live canvas files install reads private fields of the editor by name, inside a
 * string no compiler checks. Run against the real editor, a field that moved is seen here.
 */
import { beforeEach, expect, it, vi } from 'vitest'
import { CANVAS_TRACE_DUMP, CANVAS_TRACE_INSTALL } from '../e2e/helpers/canvasTrace'
import { cards, setup } from '../helpers/canvasEditorHarness'

interface TraceEntry {
  event: string
  value?: unknown
  error?: string
  textTimer: boolean
  failing: boolean
  editing: string | null
}
interface TraceDump {
  trace: TraceEntry[]
  editorStatus?: string
}
type Harness = ReturnType<typeof setup>

const inPage = <T>(s: Harness, body: string): T =>
  new Function('view', body)(() => ({
    editor: s.editor,
    viewer: s.viewer,
    documentLease: { document: s.document },
  })) as T
const dump = (s: Harness) => inPage<TraceDump>(s, CANVAS_TRACE_DUMP)
const events = (s: Harness) => dump(s).trace.map((entry) => entry.event)
const write = (s: Harness) => {
  ;(s.editor as unknown as { selected: Set<string> }).selected = new Set(['alpha'])
  s.editor.refresh()
  s.button('Edit card text').click()
  s.input('Sample words')
}

beforeEach(() => {
  delete (window as unknown as Record<string, unknown>).__abeleCanvasTrace
})

it('follows typed words from the field to the written file', async () => {
  const s = setup(cards())
  expect(inPage(s, CANVAS_TRACE_INSTALL)).toBe(true)
  expect(dump(s).trace.at(-1)).toMatchObject({ event: 'installed', textTimer: false })
  write(s)
  expect(dump(s).trace.at(-1)).toMatchObject({
    event: 'input',
    value: 'Sample words',
    editing: 'alpha',
    textTimer: true,
  })
  s.done()
  await vi.waitFor(() => expect(events(s)).toContain('written'))
  expect(events(s)).toEqual(expect.arrayContaining(['focus', 'blur', 'pending', 'write']))
  expect(dump(s).trace.at(-1)).toMatchObject({ textTimer: false })
})

it('says why the words were not written, and what the editor showed', async () => {
  const s = setup(cards(), { textSchedule: { idle: 0, max: 0 } })
  s.publish.mockRejectedValueOnce(new Error('Sample storage unavailable'))
  inPage(s, CANVAS_TRACE_INSTALL)
  write(s)
  await vi.waitFor(() => expect(events(s)).toContain('failed'))
  expect(dump(s).trace.find((entry) => entry.event === 'failed')).toMatchObject({
    error: 'Error: Sample storage unavailable',
  })
  const shown = s.el.querySelector('.abele-canvas-editor-status')?.textContent
  expect(shown).toBeTruthy()
  expect(dump(s).editorStatus).toBe(shown)
})
