/**
 * What the editor's parts own between them: the clipboard and what is dropped, the properties of a
 * connection, the draft of a card's words, and the hook a document's other readers wait on.
 */
import { describe, expect, it, vi } from 'vitest'
import { cards, pointer, setup } from '../helpers/canvasEditorHarness'

type Harness = ReturnType<typeof setup>
const ports = (s: Harness) => (s.editor as unknown as { ports: Record<string, unknown> }).ports
const pick = (s: Harness, ...ids: string[]) =>
  ((s.editor as unknown as { selected: Set<string> }).selected = new Set(ids))
const roomy = (s: Harness) => {
  Object.defineProperty(s.viewer.stage, 'clientWidth', { value: 1000 })
  Object.defineProperty(s.viewer.stage, 'clientHeight', { value: 800 })
  s.viewer.setCamera({ x: 0, y: 0, zoom: 1 })
}

describe('what lands on a canvas', () => {
  it('stands files dropped from the vault side by side, as one step', async () => {
    const s = setup(cards())
    roomy(s)
    ports(s).droppedPaths = () => ['sample-one.md', 'sample-two.png']
    const event = new MouseEvent('drop', {
      clientX: 400,
      clientY: 500,
      bubbles: true,
      cancelable: true,
    })
    Object.defineProperty(event, 'dataTransfer', { value: { files: [], getData: () => '' } })
    s.viewer.stage.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    await vi.waitFor(() => expect(s.document.session.graph.nodes).toHaveLength(5))
    const [one, two] = s.document.session.graph.nodes.slice(3)
    expect(one).toMatchObject({ file: 'sample-one.md', x: 240, y: 300, width: 400, height: 400 })
    expect(two).toMatchObject({ file: 'sample-two.png', x: 680, y: 380, width: 320, height: 240 })
    expect(s.editor.controls.picked().ids).toEqual([one.id, two.id])
    expect(s.document.session.localHistory.undo).toBe(1)
  })
  it('pastes what was copied here when the page may not read the clipboard back', async () => {
    const s = setup(cards())
    roomy(s)
    pick(s, 'alpha')
    await s.editor.controls.act('copy')
    pointer(s, 'pointermove', 400, 500, { pointerType: 'mouse' })
    const event = new Event('paste', { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'clipboardData', { value: { files: [], getData: () => '' } })
    s.el.dispatchEvent(event)
    await vi.waitFor(() => expect(s.document.session.graph.nodes).toHaveLength(4))
    const made = s.document.session.graph.nodes[3]
    expect(made).toMatchObject({ text: 'alpha', x: 270, y: 420 })
    expect(s.editor.controls.picked().ids).toEqual([made.id])
  })
})

describe('the properties of a connection', () => {
  it('swap its arrows, and swap them back from what was applied', () => {
    const s = setup(cards())
    pick(s, 'connection')
    s.editor.refresh()
    s.button('Reverse connection arrows').click()
    expect(s.document.session.graph.edges[0]).toMatchObject({ fromEnd: 'arrow', toEnd: 'none' })
    s.button('Reverse connection arrows').click()
    expect(s.document.session.graph.edges[0]).toMatchObject({ fromEnd: 'none', toEnd: 'arrow' })
    expect(s.document.session.localHistory.undo).toBe(2)
    expect(s.notice).not.toHaveBeenCalled()
  })
})

describe('a card whose words could not be written', () => {
  it('closes its field when the draft is discarded, and can be written again', async () => {
    const s = setup(cards(), { textSchedule: { idle: 0, max: 0 } })
    s.publish.mockRejectedValueOnce(new Error('Sample storage unavailable'))
    pick(s, 'alpha')
    s.editor.refresh()
    s.button('Edit card text').click()
    s.input('Sample words')
    await vi.waitFor(() => expect(s.button('Discard local draft').hidden).toBe(false))
    expect(s.editor.writeFailing).toBe(true)
    s.button('Discard local draft').click()
    await vi.waitFor(() => expect(s.editor.controls.editing()).toBeNull())
    await vi.waitFor(() => expect(s.button('Edit card text').disabled).toBe(false))
    expect(s.editor.writeFailing).toBe(false)
    expect(s.document.session.graph).toEqual(cards())
    expect(s.document.session.busy).toBe(false)
    s.button('Edit card text').click()
    s.input('Later words')
    s.done()
    await vi.waitFor(() =>
      expect(s.document.session.committed.graph.nodes[0].text).toBe('Later words')
    )
  })
})

describe('the hook other readers of the file wait on', () => {
  it('moves to the document shown now and lets the last one go', () => {
    const s = setup(cards()),
      other = setup(cards())
    const first = s.document.writes
    expect(first).not.toBeNull()
    other.document.writes = null
    vi.spyOn(ports(s) as { document(): unknown }, 'document').mockReturnValue(other.document)
    s.editor.refresh()
    expect(s.document.writes).toBeNull()
    expect(other.document.writes).not.toBeNull()
    expect(other.document.writes).not.toBe(first)
  })
})
