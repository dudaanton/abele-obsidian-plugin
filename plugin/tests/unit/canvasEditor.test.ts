import { describe, expect, it, vi } from 'vitest'
import { emptyCanvas, type CanvasGraph } from '@/canvas/core/model'
import { linesOf } from '@/canvas/core/primitives'
import { cards, pointer, setup } from '../helpers/canvasEditorHarness'

describe('human canvas ink editing', () => {
  const drawn = (): CanvasGraph => ({
    nodes: [],
    edges: [],
    abele: {
      ink: [
        {
          version: 1,
          id: 'first',
          tool: 'pen',
          color: '1',
          size: 2,
          points: [20, 100, 0.5, 180, 100, 0.5],
        },
        {
          version: 1,
          id: 'second',
          tool: 'pen',
          color: '2',
          size: 2,
          points: [20, 180, 0.5, 180, 180, 0.5],
        },
      ],
    },
  })
  it('erases swept strokes in one history entry and restores them on undo', async () => {
    const s = setup(drawn())
    s.viewer.setCamera({ x: 0, y: 0, zoom: 1 })
    expect(s.button('Erase whole strokes')).not.toBeNull()
    s.button('Erase whole strokes').click()
    pointer(s, 'pointerdown', 100, 80, { buttons: 1 })
    pointer(s, 'pointermove', 100, 200, { buttons: 1 })
    pointer(s, 'pointerup', 100, 200)
    await vi.waitFor(() => expect(s.document.session.history.undo).toBe(1))
    expect(s.document.session.graph.abele.ink).toEqual([])
    s.button('Undo canvas change').click()
    await vi.waitFor(() => expect(s.document.session.graph).toEqual(drawn()))
  })
  it('partially erases sparse strokes and cancels on a second finger without writing', async () => {
    const s = setup(drawn())
    s.viewer.setCamera({ x: 0, y: 0, zoom: 1 })
    expect(s.button('Erase part of strokes')).not.toBeNull()
    s.button('Erase part of strokes').click()
    pointer(s, 'pointerdown', 100, 100, { buttons: 1 })
    pointer(s, 'pointerdown', 200, 200, { pointerId: 2, buttons: 1 })
    expect(s.document.session.graph).toEqual(drawn())
    expect(s.publish).not.toHaveBeenCalled()
    pointer(s, 'pointerup', 100, 100)
    pointer(s, 'pointerup', 200, 200, { pointerId: 2 })
    pointer(s, 'pointerdown', 100, 100, { buttons: 1 })
    pointer(s, 'pointerup', 100, 100)
    await vi.waitFor(() => expect(s.document.session.history.undo).toBe(1))
    expect(s.document.session.graph.abele.ink).toHaveLength(3)
  })
  it('detaches an annotation, explicitly attaches ink to the selected card and groups/ungroups with undo', async () => {
    const g = drawn()
    g.nodes.push({
      id: 'card',
      type: 'text',
      text: 'Sample',
      x: 0,
      y: 0,
      width: 200,
      height: 140,
      abele: {
        ink: [
          {
            version: 1,
            id: 'owned',
            tool: 'pen',
            color: '2',
            size: 4,
            points: [20, 20, 0.5, 180, 20, 0.5],
            frame: { width: 200, height: 140 },
          },
        ],
      },
    })
    const s = setup(g)
    s.viewer.setCamera({ x: 0, y: 0, zoom: 1 })
    s.button('Lasso canvas objects').click()
    pointer(s, 'pointerdown', 100, 20)
    pointer(s, 'pointerup', 100, 20)
    s.button('Detach selected ink').click()
    await vi.waitFor(() => expect(s.document.session.history.undo).toBe(1))
    expect(s.document.session.graph.nodes[0].abele.ink).toEqual([])
    s.button('Undo canvas change').click()
    await vi.waitFor(() => expect(s.document.session.graph).toEqual(g))
    s.button('Toggle lasso multiple selection').click()
    pointer(s, 'pointerdown', 100, 60)
    pointer(s, 'pointerup', 100, 60)
    pointer(s, 'pointerdown', 100, 180)
    pointer(s, 'pointerup', 100, 180)
    s.button('Toggle lasso multiple selection').click()
    expect(s.viewer.selection).toEqual(new Set(['owned', 'card', 'second']))
    s.button('Attach selected ink').click()
    await vi.waitFor(() => expect(s.document.session.graph.nodes[0].abele.ink).toHaveLength(2))
    s.button('Undo canvas change').click()
    await vi.waitFor(() => expect(s.document.session.graph).toEqual(g))
    s.button('Group canvas selection').click()
    await vi.waitFor(() => expect(s.document.session.graph.nodes).toHaveLength(2))
    const grouped = s.document.session.graph
    expect((grouped.nodes[1].abele.ink as { id: string }[]).map((s) => s.id)).toEqual(['second'])
    s.button('Ungroup canvas selection').click()
    await vi.waitFor(() => expect(s.document.session.graph.nodes).toHaveLength(1))
    expect((s.document.session.graph.abele.ink as { id: string }[]).map((s) => s.id)).toContain(
      'second'
    )
    s.button('Undo canvas change').click()
    await vi.waitFor(() => expect(s.document.session.graph).toEqual(grouped))
    s.button('Undo canvas change').click()
    await vi.waitFor(() => expect(s.document.session.graph).toEqual(g))
  })
  it('cancels eraser previews on capture loss, Escape, Fit and source changes; a pen ignores a resting finger', async () => {
    for (const cancel of ['lostpointercapture', 'Escape', 'Fit', 'source']) {
      const s = setup(drawn())
      s.viewer.setCamera({ x: 0, y: 0, zoom: 1 })
      s.button('Erase whole strokes').click()
      pointer(s, 'pointerdown', 100, 100, { pointerType: 'pen', buttons: 1 })
      pointer(s, 'pointerdown', 200, 200, { pointerId: 2 })
      expect(s.document.session.busy).toBe(true)
      if (cancel === 'Escape')
        s.el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      else if (cancel === 'Fit') s.viewer.fit()
      else if (cancel === 'source') {
        s.document.observe({ graph: drawn(), revision: 'external' })
      } else pointer(s, cancel, 100, 100)
      expect(s.document.session.graph).toEqual(drawn())
      expect(s.document.session.dirty).toBe(false)
      expect(s.publish).not.toHaveBeenCalled()
    }
  })
  it('deletes a card and its separately selected annotation once, without trapping a draft', async () => {
    const g = drawn()
    g.nodes.push({
      id: 'card',
      type: 'text',
      text: 'Sample',
      x: 0,
      y: 0,
      width: 200,
      height: 140,
      abele: {
        ink: [
          {
            version: 1,
            id: 'owned',
            tool: 'pen',
            color: '1',
            size: 2,
            points: [20, 20, 0.5],
            frame: { width: 200, height: 140 },
          },
        ],
      },
    })
    const s = setup(g)
    s.viewer.setCamera({ x: 0, y: 0, zoom: 1 })
    s.button('Lasso canvas objects').click()
    s.button('Toggle lasso multiple selection').click()
    pointer(s, 'pointerdown', 100, 60)
    pointer(s, 'pointerup', 100, 60)
    pointer(s, 'pointerdown', 20, 20)
    pointer(s, 'pointerup', 20, 20)
    expect(s.viewer.selection).toEqual(new Set(['card', 'owned']))
    s.button('Delete canvas selection').click()
    await vi.waitFor(() => expect(s.document.session.history.undo).toBe(1))
    expect(s.document.session.busy).toBe(false)
    expect(s.document.session.graph.nodes).toEqual([])
    s.button('Undo canvas change').click()
    await vi.waitFor(() => expect(s.document.session.graph).toEqual(g))
  })
  it('retains a failed partial erase as an ordinary human draft and retries once', async () => {
    const s = setup(drawn())
    s.viewer.setCamera({ x: 0, y: 0, zoom: 1 })
    s.button('Erase part of strokes').click()
    s.publish.mockRejectedValueOnce(new Error('Sample save failure'))
    pointer(s, 'pointerdown', 100, 100, { buttons: 1 })
    pointer(s, 'pointerup', 100, 100)
    await vi.waitFor(() => expect(s.publish).toHaveBeenCalledOnce())
    expect(s.document.session.dirty).toBe(true)
    expect(s.document.session.graph.abele.ink).toHaveLength(3)
    s.button('Retry save').click()
    await vi.waitFor(() => expect(s.document.session.dirty).toBe(false))
    expect(s.document.session.history.undo).toBe(1)
    s.button('Undo canvas change').click()
    await vi.waitFor(() => expect(s.document.session.graph).toEqual(drawn()))
  })
  it('lassos, moves, scales and deletes a mixed selection, with one undo per action', async () => {
    const g = drawn()
    g.nodes.push({
      id: 'card',
      type: 'text',
      text: 'Sample',
      x: 220,
      y: 80,
      width: 100,
      height: 120,
    })
    const s = setup(g)
    s.viewer.setCamera({ x: 0, y: 0, zoom: 1 })
    expect(s.button('Lasso canvas objects')).not.toBeNull()
    s.button('Lasso canvas objects').click()
    pointer(s, 'pointerdown', 0, 60, { buttons: 1 })
    for (const [x, y] of [
      [340, 60],
      [340, 220],
      [0, 220],
      [0, 60],
    ])
      pointer(s, 'pointermove', x, y, { buttons: 1 })
    pointer(s, 'pointerup', 0, 60)
    expect(s.viewer.selection).toEqual(new Set(['card', 'first', 'second']))
    expect(s.publish).not.toHaveBeenCalled()
    pointer(s, 'pointerdown', 100, 100, { buttons: 1 })
    pointer(s, 'pointermove', 130, 120, { buttons: 1 })
    pointer(s, 'pointerup', 130, 120)
    await vi.waitFor(() => expect(s.document.session.history.undo).toBe(1))
    expect(s.document.session.graph.nodes[0].x).toBe(250)
    expect(s.viewer.selection.size).toBe(3)
    s.viewer.input!.paint()
    const handle = s.el.querySelector<HTMLElement>('[aria-label="Scale canvas selection"]')!
    expect(handle).not.toBeNull()
    const x = parseFloat(handle.style.left),
      y = parseFloat(handle.style.top)
    pointer(s, 'pointerdown', x, y, { buttons: 1 })
    pointer(s, 'pointermove', x + 80, y + 40, { buttons: 1 })
    pointer(s, 'pointerup', x + 80, y + 40)
    await vi.waitFor(() => expect(s.document.session.history.undo).toBe(2))
    s.button('Delete canvas selection').click()
    await vi.waitFor(() => expect(s.document.session.history.undo).toBe(3))
    expect(s.document.session.graph.nodes).toEqual([])
    expect(s.document.session.graph.abele.ink).toEqual([])
    s.button('Undo canvas change').click()
    await vi.waitFor(() => expect(s.document.session.graph.nodes).toHaveLength(1))
  })
})

describe('human canvas pen', () => {
  it('gives the pen space on a phone by folding unrelated card controls until Drawing is closed', () => {
    const s = setup()
    s.button('Canvas drawing tools').click()
    expect(s.button('Add text card').hidden).toBe(true)
    expect(s.button('Shapes and connections').hidden).toBe(true)
    expect(s.button('Canvas drawing tools').hidden).toBe(false)
    expect(s.button('Undo canvas change').hidden).toBe(false)
    s.button('Canvas drawing tools').click()
    expect(s.button('Add text card').hidden).toBe(false)
  })
  it('draws free and attached ink by pointer, with one transaction per stroke and mixed undo', async () => {
    const s = setup(cards())
    s.viewer.setCamera({ x: 0, y: 0, zoom: 1 })
    expect(s.button('Draw with pen')).not.toBeNull()
    s.button('Draw with pen').click()
    pointer(s, 'pointerdown', 20, 20, { pressure: 0.2, pointerType: 'pen', buttons: 1 })
    pointer(s, 'pointermove', 80, 90, { pressure: 0.8, pointerType: 'pen', buttons: 1 })
    expect(s.document.session.busy).toBe(true)
    expect(s.document.session.graph.nodes[0].abele?.ink).toBeUndefined()
    pointer(s, 'pointerup', 100, 100, { pressure: 0, pointerType: 'pen' })
    await vi.waitFor(() => expect(s.publish).toHaveBeenCalledTimes(1))
    const ink = s.document.session.graph.nodes[0].abele.ink as { points: number[] }[]
    expect(ink[0].points).toEqual([20, 20, 0.2, 80, 90, 0.8, 100, 100, 0.8])
    s.button('Draw with marker').click()
    // The second stroke is the pen's too: once a pen has drawn here, a finger moves the canvas
    // instead of drawing (palm rejection), so a finger stroke would no longer make ink.
    pointer(s, 'pointerdown', 20, 250, { pointerType: 'pen', buttons: 1 })
    pointer(s, 'pointermove', 100, 250, { pointerType: 'pen', buttons: 1 })
    pointer(s, 'pointerup', 120, 250, { pointerType: 'pen' })
    await vi.waitFor(() => expect(s.document.session.history.undo).toBe(2))
    expect(s.document.session.graph.abele.ink).toHaveLength(1)
    s.button('Undo canvas change').click()
    await vi.waitFor(() => expect(s.document.session.history.undo).toBe(1))
    expect(s.document.session.graph.abele?.ink).toBeUndefined()
    s.button('Undo canvas change').click()
    await vi.waitFor(() => expect(s.document.session.graph).toEqual(cards()))
  })
  it('discards the entire preview on cancellation, second finger, Escape or destruction', () => {
    for (const cancel of ['pointercancel', 'second', 'escape', 'destroy']) {
      const s = setup(cards())
      s.viewer.setCamera({ x: 0, y: 0, zoom: 1 })
      expect(s.button('Draw with pen')).not.toBeNull()
      s.button('Draw with pen').click()
      pointer(s, 'pointerdown', 30, 30, { buttons: 1 })
      pointer(s, 'pointermove', 80, 80, { buttons: 1 })
      if (cancel === 'second') pointer(s, 'pointerdown', 200, 200, { pointerId: 2, buttons: 1 })
      else if (cancel === 'escape')
        s.el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      else if (cancel === 'destroy') s.editor.destroy()
      else pointer(s, cancel, 80, 80)
      expect(s.document.session.dirty).toBe(false)
      expect(s.document.session.busy).toBe(false)
      expect(s.document.session.graph).toEqual(cards())
      expect(s.publish).not.toHaveBeenCalled()
    }
  })
  it('ignores a resting finger while a pen is down, and samples without redrawing card layers', async () => {
    const s = setup(cards())
    s.viewer.setCamera({ x: 0, y: 0, zoom: 1 })
    s.button('Draw with pen').click()
    pointer(s, 'pointerdown', 20, 20, { pointerType: 'pen', buttons: 1, pressure: 0.3 })
    const draw = vi.spyOn(s.viewer, 'draw')
    pointer(s, 'pointerdown', 200, 200, { pointerId: 2, buttons: 1 })
    for (let i = 0; i < 100; i++)
      pointer(s, 'pointermove', 30 + i, 40 + i, { pointerType: 'pen', buttons: 1, pressure: 0.6 })
    expect(s.document.session.busy).toBe(true)
    expect(draw).not.toHaveBeenCalled()
    pointer(s, 'pointerup', 130, 140, { pointerType: 'pen' })
    await vi.waitFor(() => expect(s.document.session.history.undo).toBe(1))
    expect(s.document.session.graph.nodes[0].abele.ink).toHaveLength(1)
  })
  it('uses coalesced samples, excludes predictions from saved ink and keeps a failed save visible', async () => {
    const s = setup()
    s.viewer.setCamera({ x: 0, y: 0, zoom: 1 })
    expect(s.button('Draw with pen')).not.toBeNull()
    s.button('Draw with pen').click()
    s.publish.mockRejectedValueOnce(new Error('Sample save failure'))
    pointer(s, 'pointerdown', 10, 20, { buttons: 1 })
    const move = new PointerEvent('pointermove', {
      pointerId: 1,
      pointerType: 'touch',
      clientX: 40,
      clientY: 50,
      buttons: 1,
      bubbles: true,
    })
    Object.assign(move, {
      getCoalescedEvents: () => [new PointerEvent('pointermove', { clientX: 30, clientY: 40 })],
      getPredictedEvents: () => [new PointerEvent('pointermove', { clientX: 900, clientY: 900 })],
    })
    s.viewer.stage.dispatchEvent(move)
    pointer(s, 'pointerup', 40, 50)
    await vi.waitFor(() => expect(s.publish).toHaveBeenCalledOnce())
    const ink = s.document.session.graph.abele.ink as { points: number[] }[]
    expect(ink[0].points).toEqual([10, 20, 0.5, 30, 40, 0.5, 40, 50, 0.5])
    expect(s.document.session.dirty).toBe(true)
    expect(s.button('Retry save').hidden).toBe(false)
  })
})

describe('human shapes and connections', () => {
  it('adds any of the eight shapes through the controls', async () => {
    const s = setup()
    const shape = s.el.querySelector<HTMLSelectElement>('[aria-label="Canvas shape"]')!
    expect(shape).not.toBeNull()
    expect(shape.options).toHaveLength(8)
    shape.value = 'diamond'
    s.button('Add canvas shape').click()
    s.input('Decision')
    s.done()
    await vi.waitFor(() => expect(s.document.session.dirty).toBe(false))
    expect(s.document.session.graph.nodes[0]).toMatchObject({
      type: 'text',
      text: 'Decision',
      styleAttributes: { shape: 'diamond' },
    })
  })
  it('changes a selected shape and its native color in one undo item', async () => {
    const s = setup(cards())
    s.viewer.setCamera({ x: 0, y: 0, zoom: 1 })
    pointer(s, 'pointerdown', 130, 80)
    pointer(s, 'pointerup', 130, 80)
    s.el.querySelector<HTMLSelectElement>('[aria-label="Canvas shape"]')!.value = 'circle'
    const color = s.el.querySelector<HTMLSelectElement>('[aria-label="Shape color"]')!
    expect(color).not.toBeNull()
    color.value = '4'
    s.button('Apply selected shape').click()
    await vi.waitFor(() => expect(s.document.session.history.undo).toBe(1))
    expect(s.document.session.graph.nodes[0]).toMatchObject({
      styleAttributes: { shape: 'circle' },
      color: '4',
    })
    s.button('Undo canvas change').click()
    await vi.waitFor(() => expect(s.document.session.graph).toEqual(cards()))
  })
  it('selects connections over group backgrounds, rather than dragging the group', () => {
    const graph = cards()
    graph.nodes.unshift({ id: 'frame', type: 'group', x: -40, y: -40, width: 920, height: 240 })
    const s = setup(graph)
    s.viewer.setCamera({ x: 0, y: 0, zoom: 1 })
    pointer(s, 'pointerdown', 280, 80)
    pointer(s, 'pointerup', 280, 80)
    expect(s.viewer.selection.has('connection')).toBe(true)
    expect(s.publish).not.toHaveBeenCalled()
  })
  it('keeps pending-save controls out of a connector preview so a wrapped phone toolbar cannot move the target', async () => {
    const graph = cards()
    graph.edges = []
    const s = setup(graph)
    s.viewer.stage.getBoundingClientRect = () => ({
      x: 0,
      y: 100 + (s.button('Retry save').hidden ? 0 : 52),
      left: 0,
      top: 100 + (s.button('Retry save').hidden ? 0 : 52),
      width: 390,
      height: 230,
      right: 390,
      bottom: 330,
      toJSON: () => ({}),
    })
    s.viewer.setCamera({ x: 0, y: 0, zoom: 0.5 })
    s.button('Draw connection').click()
    pointer(s, 'pointerdown', 65, 140)
    pointer(s, 'pointermove', 130, 140)
    expect(s.button('Retry save').hidden).toBe(true)
    expect(s.button('Discard local draft').hidden).toBe(true)
    pointer(s, 'pointerup', 215, 140)
    await vi.waitFor(() => expect(s.document.session.graph.edges).toHaveLength(1))
    expect(s.document.session.graph.edges[0]).toMatchObject({ fromNode: 'alpha', toNode: 'beta' })
    // Written history follows the batched write.
    await vi.waitFor(() => expect(s.document.session.history.undo).toBe(1))
  })
  it('connects by touch with preview only, selects, reconnects and deletes an edge with atomic undo', async () => {
    const graph = cards()
    graph.edges = []
    const s = setup(graph)
    s.viewer.setCamera({ x: 0, y: 0, zoom: 1 })
    s.button('Draw connection').click()
    pointer(s, 'pointerdown', 130, 80)
    pointer(s, 'pointermove', 280, 80)
    expect(s.document.session.busy).toBe(true)
    expect(s.document.session.graph.edges).toHaveLength(0)
    expect(s.publish).not.toHaveBeenCalled()
    pointer(s, 'pointerup', 430, 80)
    await vi.waitFor(() => expect(s.document.session.history.undo).toBe(1))
    const edge = s.document.session.graph.edges[0]
    expect(edge).toMatchObject({ fromNode: 'alpha', toNode: 'beta' })
    s.button('Select canvas objects').click()
    pointer(s, 'pointerdown', 280, 80)
    pointer(s, 'pointerup', 280, 80)
    expect(s.viewer.selection.has(edge.id)).toBe(true)
    const label = s.el.querySelector<HTMLInputElement>('[aria-label="Connection label"]')!
    label.value = 'Next step'
    s.button('Apply connection style').click()
    await vi.waitFor(() => expect(s.document.session.history.undo).toBe(2))
    expect(s.document.session.graph.edges[0].label).toBe('Next step')
    pointer(s, 'pointerdown', 300, 80)
    pointer(s, 'pointermove', 560, 80)
    pointer(s, 'pointerup', 730, 80)
    await vi.waitFor(() => expect(s.document.session.history.undo).toBe(3))
    expect(s.document.session.graph.edges[0]).toMatchObject({
      id: edge.id,
      toNode: 'gamma',
      label: 'Next step',
    })
    s.button('Delete selected card').click()
    await vi.waitFor(() => expect(s.document.session.graph.edges).toHaveLength(0))
    s.button('Undo canvas change').click()
    await vi.waitFor(() => expect(s.document.session.graph.edges[0]?.toNode).toBe('gamma'))
  })
  it.each(['empty release', 'pointercancel', 'second finger', 'source change'])(
    'cancels an incomplete connection on %s',
    (reason) => {
      const graph = cards()
      graph.edges = []
      const s = setup(graph)
      s.viewer.setCamera({ x: 0, y: 0, zoom: 1 })
      s.button('Draw connection').click()
      pointer(s, 'pointerdown', 130, 80)
      pointer(s, 'pointermove', 280, 80)
      if (reason === 'pointercancel') pointer(s, 'pointercancel', 280, 80)
      else if (reason === 'second finger') pointer(s, 'pointerdown', 400, 80, { pointerId: 2 })
      else if (reason === 'source change') {
        const external = cards()
        external.edges = []
        external.nodes[0].text = 'External'
        s.document.observe({ graph: external, revision: 'external' })
        pointer(s, 'pointerup', 430, 80)
      } else pointer(s, 'pointerup', 280, 80)
      expect(s.publish).not.toHaveBeenCalled()
      expect(s.document.session.dirty).toBe(false)
      expect(s.document.session.graph.edges).toHaveLength(0)
    }
  )
  it('refuses a free-line write into an incompatible extension without trapping an active draft', async () => {
    const graph = { ...emptyCanvas(), abele: { lines: { version: 9, payload: 'opaque' } } }
    const s = setup(graph)
    s.viewer.setCamera({ x: 0, y: 0, zoom: 1 })
    s.button('Draw free arrow').click()
    pointer(s, 'pointerdown', 30, 30)
    pointer(s, 'pointermove', 130, 80)
    pointer(s, 'pointerup', 230, 130)
    await vi.waitFor(() => expect(s.document.session.busy).toBe(false))
    expect(s.document.session.dirty).toBe(false)
    expect(s.document.session.graph).toEqual(graph)
    expect(s.publish).not.toHaveBeenCalled()
  })
  it.each(['connection', 'line', 'arrow'])(
    'applies both arrow ends from chrome controls to a %s',
    async (kind) => {
      const graph = cards()
      graph.edges[0].toEnd = 'none'
      if (kind !== 'connection') {
        graph.edges = []
        graph.abele = {
          lines: [
            {
              version: 1,
              id: 'connection',
              from: { x: 260, y: 80 },
              to: { x: 300, y: 80 },
              toEnd: kind === 'arrow' ? 'arrow' : 'none',
            },
          ],
        }
      }
      const s = setup(graph)
      s.viewer.setCamera({ x: 0, y: 0, zoom: 1 })
      pointer(s, 'pointerdown', 280, 80)
      pointer(s, 'pointerup', 280, 80)
      expect(s.viewer.selection.has('connection')).toBe(true)
      s.editor.controls.set('from-end', 'arrow')
      s.editor.controls.set('to-end', 'arrow')
      s.editor.controls.press('Apply connection style')
      await vi.waitFor(() => expect(s.publish).toHaveBeenCalledOnce())
      const saved = s.document.session.committed.graph
      const element = kind === 'connection' ? saved.edges[0] : linesOf(saved)[0]
      expect(element).toMatchObject({ fromEnd: 'arrow', toEnd: 'arrow' })
    }
  )
  it('applying an unchanged connection style does not write or add history', () => {
    const s = setup(cards())
    s.viewer.setCamera({ x: 0, y: 0, zoom: 1 })
    pointer(s, 'pointerdown', 280, 80)
    pointer(s, 'pointerup', 280, 80)
    s.button('Apply connection style').click()
    expect(s.publish).not.toHaveBeenCalled()
    expect(s.document.session.dirty).toBe(false)
    expect(s.document.session.graph).toEqual(cards())
  })
  it('finishing a connection caption releases text focus for touch navigation', async () => {
    const s = setup(cards())
    s.viewer.setCamera({ x: 0, y: 0, zoom: 1 })
    pointer(s, 'pointerdown', 280, 80)
    pointer(s, 'pointerup', 280, 80)
    const field = s.el.querySelector<HTMLInputElement>('[aria-label="Connection label"]')!
    field.focus()
    field.value = 'Caption'
    s.button('Apply connection style').click()
    await vi.waitFor(() => expect(s.document.session.dirty).toBe(false))
    expect(document.activeElement).not.toBe(field)
    expect(s.document.session.graph.edges[0].label).toBe('Caption')
  })
  it('does not replace a changed connection with stale property input', () => {
    const s = setup(cards())
    s.viewer.setCamera({ x: 0, y: 0, zoom: 1 })
    pointer(s, 'pointerdown', 280, 80)
    pointer(s, 'pointerup', 280, 80)
    const field = s.el.querySelector<HTMLInputElement>('[aria-label="Connection label"]')!
    field.focus()
    field.value = 'Local caption'
    const external = cards()
    external.edges[0].label = 'External caption'
    s.document.observe({ graph: external, revision: 'external' })
    s.button('Apply connection style').click()
    expect(s.publish).not.toHaveBeenCalled()
    expect(s.document.session.dirty).toBe(false)
    expect(s.document.session.graph.edges[0].label).toBe('External caption')
  })
  it('draws, moves and changes endpoints of a free arrow by touch', async () => {
    const s = setup()
    s.viewer.setCamera({ x: 0, y: 0, zoom: 1 })
    s.button('Draw free arrow').click()
    pointer(s, 'pointerdown', 30, 30)
    pointer(s, 'pointermove', 180, 120)
    pointer(s, 'pointerup', 230, 130)
    await vi.waitFor(() => expect(s.document.session.history.undo).toBe(1))
    const line = (s.document.session.graph.abele?.lines as { id: string; toEnd: string }[])[0]
    expect(line.toEnd).toBe('arrow')
    s.button('Select canvas objects').click()
    pointer(s, 'pointerdown', 130, 80)
    pointer(s, 'pointerup', 130, 80)
    expect(s.viewer.selection.has(line.id)).toBe(true)
    pointer(s, 'pointerdown', 230, 130)
    pointer(s, 'pointermove', 250, 150)
    pointer(s, 'pointerup', 270, 170)
    await vi.waitFor(() => expect(s.document.session.history.undo).toBe(2))
    expect((s.document.session.graph.abele?.lines as { to: unknown }[])[0].to).toEqual({
      x: 270,
      y: 170,
    })
    pointer(s, 'pointerdown', 150, 100)
    pointer(s, 'pointermove', 170, 120)
    pointer(s, 'pointerup', 170, 120)
    await vi.waitFor(() => expect(s.document.session.history.undo).toBe(3))
    expect((s.document.session.graph.abele?.lines as { from: unknown }[])[0].from).toEqual({
      x: 50,
      y: 50,
    })
  })
})

describe('human canvas geometry', () => {
  it('previews a zoomed drag without publishing and completes exactly one shared history entry', async () => {
    const s = setup(cards())
    s.viewer.setCamera({ x: 0, y: 0, zoom: 2 })
    pointer(s, 'pointerdown', 60, 60)
    pointer(s, 'pointermove', 100, 100)
    pointer(s, 'pointermove', 140, 120)
    expect(s.document.session.busy).toBe(true)
    expect(s.viewer.graph.nodes[0]).toMatchObject({ x: 40, y: 30 })
    expect(s.document.session.committed.graph.nodes[0].x).toBe(0)
    expect(s.publish).not.toHaveBeenCalled()
    pointer(s, 'pointerup', 140, 120)
    await vi.waitFor(() => expect(s.publish).toHaveBeenCalledOnce())
    expect(s.document.session.graph.nodes[0]).toMatchObject({ x: 40, y: 30 })
    expect(s.document.session.history).toEqual({ undo: 1, redo: 0 })
    s.button('Undo canvas change').click()
    await vi.waitFor(() => expect(s.document.session.graph.nodes[0].x).toBe(0))
    s.button('Redo canvas change').click()
    await vi.waitFor(() => expect(s.document.session.graph.nodes[0].x).toBe(40))
  })

  it.each(['pointercancel', 'lostpointercapture', 'second finger', 'Escape', 'Fit', 'close'])(
    '%s cancels a geometry preview without an accidental move or history entry',
    (reason) => {
      const s = setup(cards())
      s.viewer.setCamera({ x: 0, y: 0, zoom: 1 })
      pointer(s, 'pointerdown', 30, 30)
      pointer(s, 'pointermove', 80, 70)
      expect(s.viewer.graph.nodes[0].x).toBe(50)
      if (reason === 'second finger') {
        pointer(s, 'pointerdown', 180, 100, { pointerId: 2 })
        pointer(s, 'pointermove', 200, 140, { pointerId: 2 })
        pointer(s, 'pointerup', 200, 140, { pointerId: 2 })
        pointer(s, 'pointermove', 120, 80)
        pointer(s, 'pointerup', 120, 80)
      } else if (reason === 'Escape')
        s.el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      else if (reason === 'Fit') s.button('Fit diagram').click()
      else if (reason === 'close') s.editor.destroy()
      else pointer(s, reason, 80, 70)
      expect(s.document.session.graph).toEqual(cards())
      expect(s.document.session.dirty).toBe(false)
      expect(s.document.session.history.undo).toBe(0)
      expect(s.publish).not.toHaveBeenCalled()
    }
  )

  it('resizes a selected note with a screen-space corner target at zoom', async () => {
    const graph = cards()
    graph.nodes[0] = { ...graph.nodes[0], type: 'file', file: 'sample-note.md' }
    const s = setup(graph)
    s.viewer.setCamera({ x: 0, y: 0, zoom: 0.5 })
    pointer(s, 'pointerdown', 30, 30)
    pointer(s, 'pointerup', 30, 30)
    // 18 screen pixels beyond the corner is still within its touch target.
    pointer(s, 'pointerdown', 148, 98)
    pointer(s, 'pointermove', 178, 118)
    pointer(s, 'pointerup', 178, 118)
    await vi.waitFor(() => expect(s.publish).toHaveBeenCalledOnce())
    expect(s.document.session.graph.nodes[0]).toMatchObject({
      width: 320,
      height: 200,
      file: 'sample-note.md',
    })
    expect(s.openNode).not.toHaveBeenCalled()
  })

  it('selects three cards by touch, groups, moves descendants once, ungroups and undoes', async () => {
    const s = setup(cards())
    s.viewer.setCamera({ x: 0, y: 0, zoom: 1 })
    s.button('Toggle multiple selection').click()
    for (const x of [30, 330, 630]) {
      pointer(s, 'pointerdown', x, 30)
      pointer(s, 'pointerup', x, 30)
    }
    expect([...s.viewer.selection]).toEqual(['alpha', 'beta', 'gamma'])
    s.button('Group selected cards').click()
    await vi.waitFor(() => expect(s.document.session.graph.nodes).toHaveLength(4))
    await vi.waitFor(() => expect(s.document.session.dirty).toBe(false))
    expect(s.viewer.selection.size).toBe(1)
    s.button('Toggle multiple selection').click()
    pointer(s, 'pointerdown', 80, -20)
    pointer(s, 'pointermove', 130, 20)
    pointer(s, 'pointerup', 130, 20)
    await vi.waitFor(() => expect(s.document.session.history.undo).toBe(2))
    expect(s.document.session.graph.nodes.slice(0, 3).map((n) => [n.x, n.y])).toEqual([
      [50, 40],
      [350, 40],
      [650, 40],
    ])
    s.button('Ungroup selected group').click()
    await vi.waitFor(() => expect(s.document.session.graph.nodes).toHaveLength(3))
    s.button('Undo canvas change').click()
    await vi.waitFor(() => expect(s.document.session.graph.nodes).toHaveLength(4))
    s.button('Undo canvas change').click()
    await vi.waitFor(() => expect(s.document.session.graph.nodes[0].x).toBe(0))
  })

  it('keeps failed geometry as a visible ordinary human draft and retries it once', async () => {
    const s = setup(cards())
    s.publish.mockRejectedValueOnce(new Error('Sample unwritten save failure'))
    s.viewer.setCamera({ x: 0, y: 0, zoom: 1 })
    pointer(s, 'pointerdown', 30, 30)
    pointer(s, 'pointermove', 80, 70)
    pointer(s, 'pointerup', 80, 70)
    // Retry shows once the batched write has failed.
    await vi.waitFor(() => expect(s.button('Retry save').hidden).toBe(false))
    expect(s.button('Retry save').disabled).toBe(false)
    expect(s.document.session.committed.graph.nodes[0].x).toBe(0)
    expect(s.viewer.graph.nodes[0].x).toBe(50)
    expect(s.el.textContent).toContain('not saved')
    expect(s.document.session.history.undo).toBe(0)
    s.button('Retry save').click()
    await vi.waitFor(() => expect(s.document.session.dirty).toBe(false))
    expect(s.document.session.graph.nodes[0].x).toBe(50)
    expect(s.document.session.history.undo).toBe(1)
  })
  it('does not publish a drag that returns to its start, preserving redo', async () => {
    const s = setup(cards())
    s.viewer.setCamera({ x: 0, y: 0, zoom: 1 })
    pointer(s, 'pointerdown', 30, 30)
    pointer(s, 'pointermove', 80, 70)
    pointer(s, 'pointerup', 80, 70)
    await vi.waitFor(() => expect(s.document.session.history.undo).toBe(1))
    s.button('Undo canvas change').click()
    await vi.waitFor(() => expect(s.document.session.history.redo).toBe(1))
    s.publish.mockClear()
    pointer(s, 'pointerdown', 30, 30)
    pointer(s, 'pointermove', 80, 70)
    pointer(s, 'pointermove', 30, 30)
    pointer(s, 'pointerup', 30, 30)
    expect(s.publish).not.toHaveBeenCalled()
    expect(s.document.session.dirty).toBe(false)
    expect(s.document.session.history).toEqual({ undo: 0, redo: 1 })
  })
  it('box-selects by touch and Shift-click toggles without moving or publishing', () => {
    const s = setup(cards())
    s.viewer.setCamera({ x: 0, y: 0, zoom: 1 })
    s.button('Toggle multiple selection').click()
    pointer(s, 'pointerdown', -30, -30)
    pointer(s, 'pointermove', 570, 190)
    pointer(s, 'pointerup', 570, 190)
    expect([...s.viewer.selection]).toEqual(['alpha', 'beta'])
    s.button('Toggle multiple selection').click()
    pointer(s, 'pointerdown', 330, 30, { pointerType: 'mouse', shiftKey: true })
    pointer(s, 'pointerup', 330, 30, { pointerType: 'mouse', shiftKey: true })
    expect([...s.viewer.selection]).toEqual(['alpha'])
    expect(s.document.session.dirty).toBe(false)
    expect(s.publish).not.toHaveBeenCalled()
  })
  it('refuses stale geometry when the source changes before the drag threshold', () => {
    const s = setup(cards())
    s.viewer.setCamera({ x: 0, y: 0, zoom: 1 })
    pointer(s, 'pointerdown', 30, 30)
    const external = cards()
    external.nodes[0].width = 400
    external.nodes[0].text = 'External content'
    s.document.observe({ graph: external, revision: 'external' })
    pointer(s, 'pointermove', 80, 70)
    pointer(s, 'pointerup', 80, 70)
    expect(s.publish).not.toHaveBeenCalled()
    expect(s.document.session.graph).toEqual(external)
    expect(s.document.session.dirty).toBe(false)
  })
  it('refuses geometry publication if source changes during the gesture', () => {
    const s = setup(cards())
    s.viewer.setCamera({ x: 0, y: 0, zoom: 1 })
    pointer(s, 'pointerdown', 30, 30)
    pointer(s, 'pointermove', 80, 70)
    const external = cards()
    external.nodes[0].text = 'External content'
    s.document.observe({ graph: external, revision: 'external' })
    pointer(s, 'pointerup', 80, 70)
    expect(s.publish).not.toHaveBeenCalled()
    expect(s.document.session.graph).toEqual(external)
  })
})

describe('canvas changes apply in memory at once and are written in batches', () => {
  const written = async (s: ReturnType<typeof setup>, undo: number) => {
    await vi.waitFor(() => expect(s.document.session.history.undo).toBe(undo))
    await vi.waitFor(() => expect(s.document.session.busy || s.document.session.dirty).toBe(false))
  }
  const stroke = (s: ReturnType<typeof setup>, y: number) => {
    pointer(s, 'pointerdown', 20, y, { buttons: 1 })
    pointer(s, 'pointermove', 80, y, { buttons: 1 })
    pointer(s, 'pointerup', 100, y)
  }
  it('shows quick strokes and undoes them at once, then writes them together, one undo step each', async () => {
    const s = setup(emptyCanvas(), { schedule: { idle: 30, max: 1000 } })
    s.viewer.setCamera({ x: 0, y: 0, zoom: 1 })
    s.button('Draw with pen').click()
    for (const y of [20, 120, 220]) stroke(s, y)
    expect(s.document.session.graph.abele?.ink).toHaveLength(3)
    expect(s.document.session.localHistory).toEqual({ undo: 3, redo: 0 })
    expect(s.publish).not.toHaveBeenCalled()
    await written(s, 3)
    expect(s.publish).toHaveBeenCalledOnce()
    expect(s.document.session.committed.graph.abele.ink).toHaveLength(3)
    s.button('Undo canvas change').click()
    expect(s.document.session.graph.abele.ink).toHaveLength(2)
    s.button('Undo canvas change').click()
    expect(s.document.session.graph.abele.ink).toHaveLength(1)
    await written(s, 1)
    expect(s.document.session.history).toEqual({ undo: 1, redo: 2 })
  })
  it('keeps drawing while a write is in flight and writes the later strokes next', async () => {
    const s = setup(emptyCanvas(), { delay: 50 })
    s.viewer.setCamera({ x: 0, y: 0, zoom: 1 })
    s.button('Draw with pen').click()
    stroke(s, 20)
    await vi.waitFor(() => expect(s.document.session.busy).toBe(true))
    stroke(s, 120)
    pointer(s, 'pointerdown', 20, 220, { buttons: 1 })
    pointer(s, 'pointermove', 60, 220, { buttons: 1 })
    expect(s.document.session.graph.abele?.ink).toHaveLength(2)
    await vi.waitFor(() => expect(s.document.session.history.undo).toBe(1))
    // The first write landing does not end the stroke being drawn.
    pointer(s, 'pointerup', 100, 220)
    await written(s, 3)
    expect(s.document.session.committed.graph.abele.ink).toHaveLength(3)
    // The second stroke is written while the third is drawn; the third goes last.
    expect(s.publish).toHaveBeenCalledTimes(3)
  })
  it('keeps a resize made right after a move, both written, two undo steps', async () => {
    const s = setup(cards(), { delay: 50 })
    s.viewer.setCamera({ x: 0, y: 0, zoom: 1 })
    pointer(s, 'pointerdown', 30, 30)
    pointer(s, 'pointermove', 80, 70)
    pointer(s, 'pointerup', 80, 70)
    await vi.waitFor(() => expect(s.document.session.busy).toBe(true))
    // The moved card's bottom-right corner is now at (310, 200).
    pointer(s, 'pointerdown', 310, 200)
    pointer(s, 'pointermove', 340, 230)
    pointer(s, 'pointerup', 340, 230)
    const moved = { x: 50, y: 40, width: 290, height: 190 }
    expect(s.document.session.graph.nodes[0]).toMatchObject(moved)
    await written(s, 2)
    expect(s.document.session.committed.graph.nodes[0]).toMatchObject(moved)
    s.button('Undo canvas change').click()
    expect(s.document.session.graph.nodes[0]).toMatchObject({ x: 50, width: 260 })
    s.button('Undo canvas change').click()
    expect(s.document.session.graph).toEqual(cards())
    await written(s, 0)
    expect(s.document.session.committed.graph).toEqual(cards())
  })
  it('applies keyboard and toolbar actions pressed during a write, in order', async () => {
    const s = setup(cards(), { delay: 50 })
    s.viewer.setCamera({ x: 0, y: 0, zoom: 1 })
    pointer(s, 'pointerdown', 30, 30)
    pointer(s, 'pointermove', 80, 70)
    pointer(s, 'pointerup', 80, 70)
    await vi.waitFor(() => expect(s.document.session.busy).toBe(true))
    expect(s.button('Delete selected card').disabled).toBe(false)
    s.el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }))
    expect(s.document.session.graph.nodes.map((n) => n.id)).toEqual(['beta', 'gamma'])
    s.button('Toggle multiple selection').click()
    for (const x of [330, 630]) {
      pointer(s, 'pointerdown', x, 30)
      pointer(s, 'pointerup', x, 30)
    }
    s.button('Group selected cards').click()
    // A new frame asks for its name; leaving it as it is gives the keys back to the canvas.
    s.editor.controls.name(null)
    s.el.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }))
    s.el.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }))
    expect(s.document.session.graph.nodes.map((n) => n.id)).toEqual(['alpha', 'beta', 'gamma'])
    await written(s, 1)
    expect(s.document.session.committed.graph.nodes[0].x).toBe(50)
    expect(s.document.session.history).toEqual({ undo: 1, redo: 2 })
  })
  it('writes at the latest after the longest wait, even while changes keep coming', async () => {
    const s = setup(emptyCanvas(), { schedule: { idle: 60, max: 120 } })
    s.viewer.setCamera({ x: 0, y: 0, zoom: 1 })
    s.button('Draw with pen').click()
    for (let i = 0; i < 8; i++) {
      stroke(s, 20 + i * 30)
      await new Promise((resolve) => setTimeout(resolve, 30))
    }
    expect(s.publish).toHaveBeenCalled()
    await written(s, 8)
  })
  it('writes at once when the window loses focus, the page is hidden, or the canvas closes', async () => {
    for (const exit of ['blur', 'hidden', 'close'] as const) {
      const s = setup(emptyCanvas(), { schedule: { idle: 60_000, max: 60_000 } })
      s.viewer.setCamera({ x: 0, y: 0, zoom: 1 })
      s.button('Draw with pen').click()
      stroke(s, 20)
      expect(s.publish).not.toHaveBeenCalled()
      if (exit === 'blur') window.dispatchEvent(new Event('blur'))
      else if (exit === 'hidden') {
        const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
        document.dispatchEvent(new Event('visibilitychange'))
        state.mockRestore()
      } else expect(await s.editor.close()).toBe(true)
      await vi.waitFor(() => expect(s.publish).toHaveBeenCalledOnce())
      await vi.waitFor(() => expect(s.document.session.dirty).toBe(false))
      expect(s.document.session.committed.graph.abele.ink).toHaveLength(1)
      s.editor.destroy()
    }
  })
  it('lets anyone else reading or writing the file wait for the local changes first', async () => {
    const s = setup(emptyCanvas(), { schedule: { idle: 60_000, max: 60_000 } })
    s.viewer.setCamera({ x: 0, y: 0, zoom: 1 })
    s.button('Draw with pen').click()
    stroke(s, 20)
    expect(await s.document.writes!.flush()).toBe(true)
    expect(s.document.session.committed.graph.abele.ink).toHaveLength(1)
  })
  it('keeps changes made during a write whose outcome is unknown local, never replaying them', async () => {
    const s = setup(cards(), { delay: 50 })
    s.viewer.setCamera({ x: 0, y: 0, zoom: 1 })
    s.publish.mockImplementationOnce(async () => {
      const session = s.document.session,
        token = session.prepareDraft()
      session.apply(token, session.committed)
      await new Promise((resolve) => setTimeout(resolve, 50))
      session.quarantine(token, 'unknown')
      s.document.notify()
    })
    pointer(s, 'pointerdown', 30, 30)
    pointer(s, 'pointermove', 80, 70)
    pointer(s, 'pointerup', 80, 70)
    await vi.waitFor(() => expect(s.document.session.busy).toBe(true))
    pointer(s, 'pointerdown', 450, 100)
    pointer(s, 'pointermove', 500, 140)
    pointer(s, 'pointerup', 500, 140)
    expect(s.document.session.graph.nodes[1].x).toBe(350)
    await vi.waitFor(() => expect(s.document.session.publicationOutcome).toBe('unknown'))
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(s.publish).toHaveBeenCalledOnce()
    // Retained for the review exit, both changes; the file is not touched again.
    expect(s.document.session.graph.nodes.map((n) => n.x)).toEqual([50, 350, 600])
    expect(s.document.session.committed.graph).toEqual(cards())
    expect(s.button('Draw with pen').disabled).toBe(true)
  })
  it('still refuses a gesture when the source changes under it', async () => {
    const s = setup(cards(), { delay: 50 })
    s.viewer.setCamera({ x: 0, y: 0, zoom: 1 })
    pointer(s, 'pointerdown', 30, 30)
    pointer(s, 'pointermove', 80, 70)
    pointer(s, 'pointerup', 80, 70)
    pointer(s, 'pointerdown', 450, 100)
    pointer(s, 'pointermove', 500, 140)
    await vi.waitFor(() => expect(s.document.session.history.undo).toBe(1))
    const external = s.document.session.committed.graph
    external.nodes[2].text = 'External content'
    s.document.observe({ graph: external, revision: 'external' })
    pointer(s, 'pointermove', 520, 150)
    pointer(s, 'pointerup', 520, 150)
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(s.publish).toHaveBeenCalledOnce()
    expect(s.document.session.graph).toEqual(external)
    expect(s.document.session.dirty).toBe(false)
  })
})

describe('card text saves itself', () => {
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
  it('renders no save control for card text, only the failure buttons', () => {
    const s = setup()
    s.button('Add text card').click()
    s.input('Typed text')
    const visible = [...s.el.querySelectorAll('button')].filter((b) => !b.hidden)
    expect(visible.map((b) => b.textContent)).not.toContainEqual(
      expect.stringMatching(/save|keep/i)
    )
    expect(s.el.querySelector('[aria-label="Save text"]')).toBeNull()
    expect(s.el.querySelector('[aria-label="Keep text draft"]')).toBeNull()
  })
  it('folds the card controls while text is typed, so a phone keyboard leaves the canvas to tap', () => {
    const s = setup()
    const folded = [
      'Shapes and connections',
      'Canvas drawing tools',
      'Add text card',
      'Add note or attachment',
      'Add link',
      'Edit card text',
      'Open selected card',
      'Delete selected card',
      'Toggle multiple selection',
      'Group selected cards',
      'Ungroup selected group',
    ]
    s.button('Add text card').click()
    s.input('Typed text')
    for (const label of folded) expect(s.button(label).hidden, label).toBe(true)
    expect(s.button('Undo canvas change').hidden).toBe(false)
    expect(s.button('Redo canvas change').hidden).toBe(false)
    s.done()
    for (const label of folded) expect(s.button(label).hidden, label).toBe(false)
  })
  it('writes typed text a moment after the last keystroke, with the card still open', async () => {
    const s = setup(emptyCanvas(), { textSchedule: { idle: 40, max: 1000 } })
    s.button('Add text card').click()
    s.input('Sample')
    await wait(20)
    s.input('Sample text')
    await wait(20)
    expect(s.publish).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(s.publish).toHaveBeenCalledOnce())
    expect(s.document.session.committed.graph.nodes[0].text).toBe('Sample text')
    expect(s.document.session.pendingSteps).toBe(0)
    s.input('Sample text, more')
    expect(s.document.session.draft?.active).toBe(true)
    expect(document.activeElement).toBe(s.field())
  })
  it('does not wait longer than the limit while typing goes on', async () => {
    const s = setup(emptyCanvas(), { textSchedule: { idle: 60, max: 150 } })
    s.button('Add text card').click()
    for (let i = 1; i <= 15 && !s.publish.mock.calls.length; i++) {
      s.input('x'.repeat(i))
      await wait(25)
    }
    expect(s.publish).toHaveBeenCalled()
    expect(s.document.session.committed.graph.nodes[0].text).toMatch(/^x+$/)
  })
  it('makes every pause its own undo step', async () => {
    const s = setup(emptyCanvas(), { textSchedule: { idle: 20, max: 1000 } })
    s.button('Add text card').click()
    s.input('First words')
    await vi.waitFor(() => expect(s.publish).toHaveBeenCalledTimes(1))
    s.input('First words and more')
    await vi.waitFor(() => expect(s.publish).toHaveBeenCalledTimes(2))
    s.done()
    await vi.waitFor(() => expect(s.document.session.dirty).toBe(false))
    expect(s.publish).toHaveBeenCalledTimes(2)
    expect(s.document.session.history).toEqual({ undo: 2, redo: 0 })
    s.button('Undo canvas change').click()
    await vi.waitFor(() => expect(s.document.session.graph.nodes[0].text).toBe('First words'))
  })
  it('writes the text typed so far when a reader or a closing tab flushes', async () => {
    const s = setup()
    s.button('Add text card').click()
    s.input('Read by an agent')
    expect(await s.document.writes!.flush()).toBe(true)
    expect(s.document.session.committed.graph.nodes[0].text).toBe('Read by an agent')
    // Still editing the same card.
    s.input('Read by an agent, then more')
    expect(s.document.session.draft?.active).toBe(true)
  })
  it('writes and ends editing on leaving the field, Escape or a canvas tap', async () => {
    const s = setup(emptyCanvas(), { schedule: { idle: 60_000, max: 60_000 } })
    s.button('Add text card').click()
    s.input('Written on blur')
    // The field stands on the card: a press anywhere else leaves it, as Save text once did.
    s.field().blur()
    expect(s.el.querySelector<HTMLElement>('.abele-canvas-text-editor')!.hidden).toBe(true)
    await vi.waitFor(() =>
      expect(s.document.session.committed.graph.nodes[0]?.text).toBe('Written on blur')
    )
    s.viewer.onSelect!(s.document.session.graph.nodes[0])
    s.button('Edit card text').click()
    s.input('Written on tap')
    s.viewer.onSelect!(null)
    expect(s.el.querySelector<HTMLElement>('.abele-canvas-text-editor')!.hidden).toBe(true)
    await vi.waitFor(() => expect(s.document.session.dirty).toBe(false))
    expect(s.document.session.committed.graph.nodes[0].text).toBe('Written on tap')
    s.viewer.onSelect!(s.document.session.graph.nodes[0])
    s.button('Edit card text').click()
    s.input('Written on Escape')
    s.done()
    expect(s.el.querySelector<HTMLElement>('.abele-canvas-text-editor')!.hidden).toBe(true)
    await vi.waitFor(() =>
      expect(s.document.session.committed.graph.nodes[0].text).toBe('Written on Escape')
    )
  })
  it('after a failed write, leaving the field keeps the card open and waits for Retry', async () => {
    const s = setup(emptyCanvas(), { textSchedule: { idle: 20, max: 1000 } })
    s.publish.mockRejectedValueOnce(new Error('Sample storage unavailable'))
    s.button('Add text card').click()
    s.input('Typed before a failure')
    await vi.waitFor(() => expect(s.button('Retry save').hidden).toBe(false))
    const calls = s.publish.mock.calls.length
    // A phone's menu sheet takes the focus too: that is not the person choosing to write again.
    s.field().blur()
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(s.publish).toHaveBeenCalledTimes(calls)
    expect(s.el.querySelector<HTMLElement>('.abele-canvas-text-editor')!.hidden).toBe(false)
    expect(s.field().value).toBe('Typed before a failure')
    s.button('Retry save').click()
    await vi.waitFor(() =>
      expect(s.document.session.committed.graph.nodes[0]?.text).toBe('Typed before a failure')
    )
  })
  it('tells about a failing write once, not again at every later attempt', async () => {
    const s = setup(emptyCanvas(), { textSchedule: { idle: 20, max: 1000 } })
    const write = s.publish.getMockImplementation()!
    s.publish.mockRejectedValue(new Error('Sample storage unavailable'))
    s.button('Add text card').click()
    s.input('Typed before failures')
    await vi.waitFor(() => expect(s.publish).toHaveBeenCalledTimes(1))
    s.field().blur()
    s.done()
    await vi.waitFor(() => expect(s.publish.mock.calls.length).toBeGreaterThan(1))
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(s.notice).toHaveBeenCalledOnce()
    expect(s.button('Retry save').hidden).toBe(false)
    s.publish.mockImplementation(write)
    s.button('Retry save').click()
    await vi.waitFor(() => expect(s.document.session.dirty).toBe(false))
  })
  it('still offers Retry, Keep and Discard when a write of typed text fails', async () => {
    const s = setup(emptyCanvas(), { textSchedule: { idle: 20, max: 1000 } })
    s.publish.mockRejectedValueOnce(new Error('Sample storage unavailable'))
    s.button('Add text card').click()
    s.input('Typed before a failure')
    await vi.waitFor(() => expect(s.button('Retry save').hidden).toBe(false))
    expect(s.button('Retry save').disabled).toBe(false)
    expect(s.button('Discard local draft').hidden).toBe(false)
    expect(s.el.textContent).toMatch(/not saved/i)
    s.button('Retry save').click()
    await vi.waitFor(() =>
      expect(s.document.session.committed.graph.nodes[0]?.text).toBe('Typed before a failure')
    )
    expect(s.button('Retry save').hidden).toBe(true)
  })
})

describe('human canvas editor', () => {
  it('creates a text card and publishes completed text once, never its composition', async () => {
    const s = setup()
    s.button('Add text card').click()
    expect(s.field()).not.toBeNull()
    expect(document.activeElement).toBe(s.field())
    s.field().dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    s.input('A composing card')
    s.done()
    expect(s.publish).not.toHaveBeenCalled()
    expect(s.document.session.committed.graph.nodes).toHaveLength(0)
    expect(s.document.session.graph.nodes[0].text).toBe('A composing card')
    s.field().dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
    s.input('Final card')
    s.done()
    await vi.waitFor(() => expect(s.document.session.dirty).toBe(false))
    expect(s.publish).toHaveBeenCalledOnce()
    expect(s.document.session.history).toEqual({ undo: 1, redo: 0 })
    expect(s.document.session.graph.nodes[0].text).toBe('Final card')
  })

  it('does not steal shortcuts or arrow keys from the text input', () => {
    const s = setup()
    s.button('Add text card').click()
    // Escape is no longer left to the field: it finishes writing on the card, as a click beside
    // it does (the canvas scenarios, step 6); that is tested in canvasMechanics.test.ts.
    for (const key of ['ArrowRight', 'Delete', 'z']) {
      const event = new KeyboardEvent('keydown', {
        key,
        ctrlKey: key === 'z',
        bubbles: true,
        cancelable: true,
      })
      s.field().dispatchEvent(event)
      expect(event.defaultPrevented).toBe(false)
    }
    expect(s.document.session.draft?.active).toBe(true)
    expect(s.document.session.graph.nodes).toHaveLength(1)
  })

  it('inserts files and links through pickers; tapping selects, opening is a separate action', async () => {
    const s = setup()
    s.button('Add note or attachment').click()
    await vi.waitFor(() => expect(s.document.session.graph.nodes).toHaveLength(1))
    await vi.waitFor(() => expect(s.document.session.dirty).toBe(false))
    const note = s.document.session.graph.nodes[0]
    s.viewer.setCamera({ x: note.x, y: note.y, zoom: 1 })
    for (const type of ['pointerdown', 'pointerup'])
      s.viewer.stage.dispatchEvent(
        new PointerEvent(type, {
          pointerId: 1,
          pointerType: 'touch',
          clientX: 40,
          clientY: 40,
          bubbles: true,
        })
      )
    expect(s.openNode).not.toHaveBeenCalled()
    expect(s.button('Edit card text').disabled).toBe(true)
    s.button('Open selected card').click()
    expect(s.openNode).toHaveBeenCalledWith(note)
    s.button('Add link').click()
    await vi.waitFor(() => expect(s.document.session.graph.nodes).toHaveLength(2))
    expect(s.document.session.graph.nodes[1].url).toBe('https://sample.example')
  })

  it.each(['file', 'link'] as const)(
    'inserts a %s after an unchanged graph is reloaded with a new revision',
    async (kind) => {
      const s = setup()
      vi.spyOn(s.editor['ports'], kind === 'file' ? 'pickFile' : 'pickLink').mockImplementation(
        async () => {
          const generation = s.document.session.generation
          s.document.observe({ graph: s.document.session.graph, revision: 'reloaded' })
          expect(s.document.session.generation).toBeGreaterThan(generation)
          return kind === 'file' ? 'sample-note.md' : 'https://sample.example'
        }
      )
      s.button(kind === 'file' ? 'Add note or attachment' : 'Add link').click()
      await vi.waitFor(() => expect(s.document.session.graph.nodes).toHaveLength(1))
      expect(s.notice).not.toHaveBeenCalled()
    }
  )

  it('inserts against the current graph after an external edit while picking', async () => {
    const s = setup()
    vi.spyOn(s.editor['ports'], 'pickFile').mockImplementation(async () => {
      s.document.observe({ graph: cards(), revision: 'external-edit' })
      return 'sample-note.md'
    })
    s.button('Add note or attachment').click()
    await vi.waitFor(() => expect(s.document.session.graph.nodes).toHaveLength(4))
    expect(s.document.session.graph.nodes.slice(0, 3)).toEqual(cards().nodes)
    expect(s.document.session.graph.edges).toEqual(cards().edges)
    expect(s.document.session.graph.nodes[3].file).toBe('sample-note.md')
    expect(s.notice).not.toHaveBeenCalled()
  })

  it('inserts after its own pending save is acknowledged while picking', async () => {
    const s = setup(cards())
    s.document.beginDraft()
    s.document.updateDraft((graph) => ({ ...graph, nodes: graph.nodes.slice(0, 2) }))
    s.document.finishDraft()
    vi.spyOn(s.editor['ports'], 'pickFile').mockImplementation(async () => {
      const generation = s.document.session.generation
      await s.publish()
      expect(s.document.session.generation).toBeGreaterThan(generation)
      return 'sample-note.md'
    })
    s.button('Add note or attachment').click()
    await vi.waitFor(() => expect(s.document.session.graph.nodes[2]?.file).toBe('sample-note.md'))
    expect(s.notice).not.toHaveBeenCalled()
  })

  it('inserts into a replacement document for the same file', async () => {
    const s = setup(),
      replacement = setup(cards())
    s.publish.mockImplementation(replacement.publish)
    vi.spyOn(s.editor['ports'], 'pickFile').mockImplementation(async () => {
      vi.spyOn(s.editor['ports'], 'document').mockReturnValue(replacement.document)
      return 'sample-note.md'
    })
    s.button('Add note or attachment').click()
    await vi.waitFor(() => expect(replacement.document.session.graph.nodes).toHaveLength(4))
    expect(s.document.session.graph.nodes).toHaveLength(0)
    expect(s.notice).not.toHaveBeenCalled()
  })

  it.each(['different-file', 'renamed', 'native', 'blocked', 'destroyed'])(
    'rejects picker insertion when the canvas becomes %s',
    async (change) => {
      const s = setup()
      vi.spyOn(s.editor['ports'], 'pickFile').mockImplementation(async () => {
        if (change === 'different-file') {
          const replacement = setup()
          replacement.document.file.path = 'other.canvas'
          vi.spyOn(s.editor['ports'], 'document').mockReturnValue(replacement.document)
        }
        if (change === 'renamed') s.document.file.path = 'renamed.canvas'
        if (change === 'native')
          vi.spyOn(s.document, 'state', 'get').mockReturnValue({
            ...s.document.state,
            native: true,
          })
        if (change === 'blocked') s.document.error = 'Sample read failure'
        if (change === 'destroyed') s.editor.destroy()
        return 'sample-note.md'
      })
      s.button('Add note or attachment').click()
      await vi.waitFor(() => expect(s.notice).toHaveBeenCalled())
      expect(s.document.session.graph.nodes).toHaveLength(0)
      expect(s.publish).not.toHaveBeenCalled()
    }
  )

  it('writes the words typed so far when everything is written at once, as on quitting', async () => {
    const s = setup(cards())
    s.editor['selected'] = new Set(['alpha'])
    s.editor.refresh()
    s.button('Edit card text').click()
    s.input('Typed just before quitting')
    expect(await s.editor.flush()).toBe(true)
    expect(s.document.session.committed.graph.nodes[0].text).toBe('Typed just before quitting')
    // The card stays open, and writing again with nothing new typed is no further step.
    expect(s.editor.controls.editing()).toBe('alpha')
    expect(await s.editor.flush()).toBe(true)
    expect(s.document.session.localHistory.undo).toBe(1)
    expect(s.publish).toHaveBeenCalledTimes(1)
  })
  it.each(['quitting', 'hiding the app'])(
    'writes a word still being composed on %s',
    async (how) => {
      const s = setup(cards())
      s.editor['selected'] = new Set(['alpha'])
      s.editor.refresh()
      s.button('Edit card text').click()
      s.field().dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
      s.input('Half a wor')
      if (how === 'quitting') expect(await s.editor.flush(true)).toBe(true)
      else {
        const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
        document.dispatchEvent(new Event('visibilitychange'))
        hidden.mockRestore()
      }
      await vi.waitFor(() =>
        expect(s.document.session.committed.graph.nodes[0].text).toBe('Half a wor')
      )
      // The field is left alone, so the word goes on being composed.
      expect(s.field().value).toBe('Half a wor')
    }
  )

  it('deletes and undoes through the shared history', async () => {
    const s = setup()
    s.button('Add text card').click()
    s.input('Keep through history')
    s.done()
    await vi.waitFor(() => expect(s.document.session.dirty).toBe(false))
    s.button('Delete selected card').click()
    await vi.waitFor(() => expect(s.document.session.committed.graph.nodes).toHaveLength(0))
    s.button('Undo canvas change').click()
    await vi.waitFor(() =>
      expect(s.document.session.graph.nodes[0]?.text).toBe('Keep through history')
    )
    s.button('Redo canvas change').click()
    await vi.waitFor(() => expect(s.document.session.graph.nodes).toHaveLength(0))
  })

  it('retains failed text visibly, offers retry only on unchanged baseline and discards locally', async () => {
    const s = setup()
    s.publish.mockRejectedValueOnce(new Error('Sample storage unavailable'))
    s.button('Add text card').click()
    s.input('Unsaved card')
    s.done()
    await vi.waitFor(() => expect(s.button('Retry save').disabled).toBe(false))
    expect(s.el.textContent).toMatch(/not saved|unsaved/i)
    expect(s.document.session.graph.nodes[0].text).toBe('Unsaved card')
    expect(s.document.session.history.undo).toBe(0)
    s.document.observe({ graph: emptyCanvas(), revision: 'external' })
    expect(s.button('Retry save').disabled).toBe(true)
    s.button('Discard local draft').click()
    await vi.waitFor(() => expect(s.document.session.dirty).toBe(false))
    expect(s.document.session.committed.revision).toBe('external')
    expect(s.publish).toHaveBeenCalledOnce()
  })

  it('does not publish a failed undo preview as a new text command through Retry save', async () => {
    const s = setup()
    s.button('Add text card').click()
    s.input('Saved card')
    s.done()
    await vi.waitFor(() => expect(s.document.session.dirty).toBe(false))
    const token = s.document.session.prepareUndo()
    s.document.session.reject(token)
    s.document.notify()
    expect(s.button('Retry save').disabled).toBe(true)
    expect(s.el.textContent).toMatch(/history.*discard|discard.*history/i)
    expect(s.document.session.history).toEqual({ undo: 1, redo: 0 })
  })

  it.each(['undo', 'redo'] as const)(
    'does not turn a failed %s preview into a human text draft',
    async (direction) => {
      const s = setup()
      s.button('Add text card').click()
      s.input('First saved text')
      s.done()
      await vi.waitFor(() => expect(s.document.session.dirty).toBe(false))
      s.button('Edit card text').click()
      s.input('Second saved text')
      s.done()
      await vi.waitFor(() => expect(s.document.session.dirty).toBe(false))
      if (direction === 'redo') {
        s.button('Undo canvas change').click()
        await vi.waitFor(() => expect(s.document.session.history.redo).toBe(1))
      }
      const token =
        direction === 'undo' ? s.document.session.prepareUndo() : s.document.session.prepareRedo()
      s.document.session.reject(token)
      s.document.notify()
      const draft = s.document.session.draft,
        history = s.document.session.history,
        generation = s.document.session.generation
      s.publish.mockClear()
      expect(s.document.draftPath).toBeNull()
      expect(s.button('Edit card text').disabled).toBe(true)
      // The handler must also refuse a stale/programmatic activation, independently of the DOM flag.
      s.button('Edit card text').disabled = false
      s.button('Edit card text').click()
      expect(s.document.session.generation).toBe(generation)
      expect(s.document.session.draft).toEqual(draft)
      expect(s.document.draftPath).toBeNull()
      expect(s.document.session.history).toEqual(history)
      expect(s.publish).not.toHaveBeenCalled()
    }
  )

  it('still lets a retained human text draft be edited and completed', async () => {
    const s = setup()
    s.publish.mockRejectedValueOnce(new Error('Sample storage unavailable'))
    s.button('Add text card').click()
    s.input('Pending human text')
    s.done()
    await vi.waitFor(() => expect(s.button('Retry save').hidden).toBe(false))
    expect(s.button('Edit card text').disabled).toBe(false)
    s.button('Edit card text').click()
    s.input('Revised human text')
    s.done()
    await vi.waitFor(() => expect(s.document.session.dirty).toBe(false))
    expect(s.document.session.committed.graph.nodes[0].text).toBe('Revised human text')
    // Adding the card and revising its text are two steps, written together.
    expect(s.document.session.history).toEqual({ undo: 2, redo: 0 })
  })

  it.each(['untouched', 'restored'] as const)(
    'saving %s text publishes nothing and preserves redo',
    async (mode) => {
      const s = setup()
      s.button('Add text card').click()
      s.input('First text')
      s.done()
      await vi.waitFor(() => expect(s.document.session.dirty).toBe(false))
      s.button('Edit card text').click()
      s.input('Second text')
      s.done()
      await vi.waitFor(() => expect(s.document.session.dirty).toBe(false))
      s.button('Undo canvas change').click()
      await vi.waitFor(() => expect(s.document.session.history).toEqual({ undo: 1, redo: 1 }))
      const baseline = s.document.session.committed
      s.publish.mockClear()
      s.button('Edit card text').click()
      if (mode === 'restored') {
        s.input('Temporary typing')
        s.input('First text')
      }
      s.done()
      await vi.waitFor(() => expect(s.document.session.dirty).toBe(false))
      expect(s.publish).not.toHaveBeenCalled()
      expect(s.document.session.committed).toEqual(baseline)
      expect(s.document.session.history).toEqual({ undo: 1, redo: 1 })
      s.button('Redo canvas change').click()
      await vi.waitFor(() => expect(s.document.session.graph.nodes[0].text).toBe('Second text'))
    }
  )

  it('publishes a retained human addition even when its text field is unchanged', async () => {
    const s = setup()
    s.publish.mockRejectedValueOnce(new Error('Sample storage unavailable'))
    s.button('Add text card').click()
    s.input('Pending addition')
    s.done()
    await vi.waitFor(() => expect(s.button('Retry save').disabled).toBe(false))
    s.publish.mockClear()
    s.button('Edit card text').click()
    s.done()
    await vi.waitFor(() => expect(s.document.session.dirty).toBe(false))
    expect(s.publish).toHaveBeenCalledOnce()
    expect(s.document.session.committed.graph.nodes[0].text).toBe('Pending addition')
    expect(s.document.session.history).toEqual({ undo: 1, redo: 0 })
  })

  it('still publishes the explicit creation of a blank text card', async () => {
    const s = setup()
    s.button('Add text card').click()
    s.done()
    await vi.waitFor(() => expect(s.document.session.dirty).toBe(false))
    expect(s.publish).toHaveBeenCalledOnce()
    expect(s.document.session.committed.graph.nodes).toHaveLength(1)
    expect(s.document.session.history.undo).toBe(1)
  })

  it('does not silently discard an unchanged text draft after an external revision', async () => {
    const s = setup()
    s.button('Add text card').click()
    s.input('Saved text')
    s.done()
    await vi.waitFor(() => expect(s.document.session.dirty).toBe(false))
    s.publish.mockClear()
    s.button('Edit card text').click()
    s.document.observe({ graph: s.document.session.committed.graph, revision: 'external-revision' })
    s.done()
    expect(s.publish).not.toHaveBeenCalled()
    expect(s.document.session.dirty).toBe(true)
    expect(s.document.session.conflict).toBe(true)
    expect(s.document.session.graph.nodes[0].text).toBe('Saved text')
  })

  it('writes active text before native handoff, since native Canvas reads the file', async () => {
    const s = setup()
    s.button('Add text card').click()
    s.input('Written before handoff')
    expect(await s.editor.prepareNative()).toBe(true)
    expect(s.document.session.dirty).toBe(false)
    expect(s.document.session.committed.graph.nodes[0].text).toBe('Written before handoff')
    expect(s.document.writer).toBe(false)
    expect(s.publish).toHaveBeenCalledOnce()
  })

  it('refuses a second leaf editing the active human draft and writes it on close', async () => {
    const s = setup()
    s.button('Add text card').click()
    s.input('Active draft')
    expect(() => s.document.beginDraft()).toThrow(/busy/i)
    expect(await s.editor.close()).toBe(true)
    expect(s.document.session.dirty).toBe(false)
    expect(s.document.session.committed.graph.nodes[0].text).toBe('Active draft')
    expect(s.publish).toHaveBeenCalledOnce()
  })
})

describe('connections pulled from a card edge', () => {
  const mouse = { pointerType: 'mouse' }
  const pull = (s: ReturnType<typeof setup>, from: [number, number], to: [number, number]) => {
    pointer(s, 'pointermove', from[0] - 20, from[1], mouse)
    pointer(s, 'pointerdown', from[0], from[1], { ...mouse, buttons: 1 })
    pointer(s, 'pointermove', (from[0] + to[0]) / 2, (from[1] + to[1]) / 2, {
      ...mouse,
      buttons: 1,
    })
    pointer(s, 'pointermove', to[0], to[1], { ...mouse, buttons: 1 })
    pointer(s, 'pointerup', to[0], to[1], mouse)
  }
  it('shows the four edge points of the card under a resting mouse', () => {
    const s = setup(cards())
    s.viewer.setCamera({ x: 0, y: 0, zoom: 1 })
    pointer(s, 'pointermove', 100, 80, mouse)
    s.viewer.input!.paint()
    const points = [...s.el.querySelectorAll<HTMLElement>('.abele-canvas-connect-point')]
    expect(points.map((p) => p.dataset.side)).toEqual(['top', 'right', 'bottom', 'left'])
  })
  it('joins the edge it was pulled from to the edge of the target nearest the pointer', async () => {
    const s = setup(cards())
    s.viewer.setCamera({ x: 0, y: 0, zoom: 1 })
    pull(s, [260, 80], [840, 150])
    await vi.waitFor(() => expect(s.publish).toHaveBeenCalled())
    const made = s.document.session.graph.edges.find((e) => e.id !== 'connection')
    expect(made).toMatchObject({
      fromNode: 'alpha',
      fromSide: 'right',
      toNode: 'gamma',
      toSide: 'bottom',
    })
  })
  it('asks what to make where it is let go over nothing, and makes a joined card there', async () => {
    const s = setup(cards())
    s.viewer.setCamera({ x: 0, y: 0, zoom: 1 })
    pull(s, [130, 160], [130, 400])
    const drop = s.editor.controls.drop()
    expect(drop).toMatchObject({ source: 'alpha', side: 'bottom', point: { x: 130, y: 400 } })
    expect(s.publish).not.toHaveBeenCalled()
    await s.editor.controls.dropAdd('card')
    const graph = s.document.session.graph
    const card = graph.nodes.find((n) => !['alpha', 'beta', 'gamma'].includes(n.id))!
    expect(card).toMatchObject({ type: 'text', y: 400, x: 130 - card.width / 2 })
    expect(graph.edges.find((e) => e.toNode === card.id)).toMatchObject({
      fromNode: 'alpha',
      fromSide: 'bottom',
      toSide: 'top',
    })
    // The new card opens for its words at once.
    expect(s.editor.controls.editing()).toBe(card.id)
  })
  it('makes nothing when the menu is closed without a choice', async () => {
    const s = setup(cards())
    s.viewer.setCamera({ x: 0, y: 0, zoom: 1 })
    pull(s, [130, 160], [130, 400])
    await s.editor.controls.dropAdd(null)
    expect(s.editor.controls.drop()).toBeNull()
    expect(s.document.session.graph.nodes).toHaveLength(3)
    expect(s.document.session.dirty).toBe(false)
    expect(s.publish).not.toHaveBeenCalled()
  })
  it('makes nothing when let go back on its own card', () => {
    const s = setup(cards())
    s.viewer.setCamera({ x: 0, y: 0, zoom: 1 })
    pull(s, [260, 80], [200, 90])
    expect(s.editor.controls.drop()).toBeNull()
    expect(s.document.session.graph.edges).toHaveLength(1)
  })
})

describe("the picked things' more menu", () => {
  const framed = (): CanvasGraph => ({
    nodes: [
      { id: 'bed', type: 'group', label: 'Bed', x: -20, y: -40, width: 600, height: 240 },
      ...cards().nodes.slice(0, 2),
    ],
    edges: [{ id: 'connection', fromNode: 'alpha', toNode: 'beta' }],
  })
  it('duplicates a frame with what is inside beside it, joined the same way', async () => {
    const s = setup(framed())
    ;(s.editor as unknown as { selected: Set<string> }).selected = new Set(['bed'])
    await s.editor.controls.act('duplicate')
    const graph = s.document.session.graph
    expect(graph.nodes).toHaveLength(6)
    const copy = graph.nodes.find((n) => n.type === 'group' && n.id !== 'bed')!
    expect([copy.x, copy.y, copy.label]).toEqual([-20 + 600 + 40, -40, 'Bed'])
    expect(graph.edges).toHaveLength(2)
    expect(s.viewer.selection).toEqual(new Set([copy.id]))
  })
  it('deletes a frame together with what is inside it in one step', async () => {
    const s = setup(framed())
    ;(s.editor as unknown as { selected: Set<string> }).selected = new Set(['bed'])
    await s.editor.controls.act('delete-with-contents')
    expect(s.document.session.graph.nodes).toEqual([])
    expect(s.document.session.graph.edges).toEqual([])
    // One step each, counted once the batch has been written.
    await vi.waitFor(() => expect(s.document.session.history.undo).toBe(1))
  })
  it('sends a card to the back', async () => {
    const s = setup(cards())
    ;(s.editor as unknown as { selected: Set<string> }).selected = new Set(['gamma'])
    await s.editor.controls.act('back')
    expect(s.document.session.graph.nodes[0].id).toBe('gamma')
  })
})

describe('a Pencil on a tablet', () => {
  const pen = { pointerType: 'pen', pressure: 0.6 }
  const stroke = (s: ReturnType<typeof setup>, y: number, extra = {}) => {
    pointer(s, 'pointerdown', 40, y, { ...pen, buttons: 1, pointerId: 5, ...extra })
    pointer(s, 'pointermove', 120, y + 10, { ...pen, buttons: 1, pointerId: 5, ...extra })
    pointer(s, 'pointerup', 200, y + 20, { ...pen, pointerId: 5, ...extra })
  }
  const inkCount = (s: ReturnType<typeof setup>) =>
    ((s.document.session.graph.abele?.ink as unknown[]) ?? []).length
  /** A canvas with the pen in hand: the Pencil does what the tool in hand does. */
  const drawing = () => {
    const s = setup()
    s.viewer.setCamera({ x: 0, y: 0, zoom: 1 })
    s.editor.controls.useTool('pen')
    return s
  }
  it('draws with the pen in hand and knows the device has a Pencil', async () => {
    const s = drawing()
    stroke(s, 400)
    await vi.waitFor(() => expect(inkCount(s)).toBe(1))
    expect(s.editor.controls.tool()).toBe('pen')
    expect(s.editor.controls.pencil()).toBe(true)
  })
  it('erases with its other end', async () => {
    const s = drawing()
    stroke(s, 400)
    await vi.waitFor(() => expect(inkCount(s)).toBe(1))
    stroke(s, 400, { buttons: 33 })
    await vi.waitFor(() => expect(inkCount(s)).toBe(0))
  })
  it('lets a finger move the canvas rather than draw once a pen has been seen', async () => {
    const s = drawing()
    stroke(s, 400)
    await vi.waitFor(() => expect(inkCount(s)).toBe(1))
    s.button('Draw with pen').click()
    pointer(s, 'pointerdown', 40, 200, { buttons: 1, pointerId: 6 })
    pointer(s, 'pointermove', 140, 200, { buttons: 1, pointerId: 6 })
    pointer(s, 'pointerup', 140, 200, { pointerId: 6 })
    expect(inkCount(s)).toBe(1)
    expect(s.viewer.camera.x).toBe(-100)
    s.editor.controls.setFingerDraws(true)
    pointer(s, 'pointerdown', 40, 200, { buttons: 1, pointerId: 7 })
    pointer(s, 'pointermove', 140, 220, { buttons: 1, pointerId: 7 })
    pointer(s, 'pointerup', 140, 220, { pointerId: 7 })
    await vi.waitFor(() => expect(inkCount(s)).toBe(2))
    s.editor.controls.setFingerDraws(false)
  })
  it('lets go of a hand already resting on the screen when the pen lands', async () => {
    const s = drawing()
    // The pen has been seen, so a finger moves the canvas.
    stroke(s, 500)
    await vi.waitFor(() => expect(inkCount(s)).toBe(1))
    pointer(s, 'pointerdown', 300, 300, { buttons: 1, pointerId: 3 })
    pointer(s, 'pointermove', 330, 320, { buttons: 1, pointerId: 3 })
    expect(s.viewer.camera.x).not.toBe(0)
    stroke(s, 400)
    expect(s.viewer.camera).toMatchObject({ x: 0, y: 0 })
    await vi.waitFor(() => expect(inkCount(s)).toBe(2))
  })
  it('keeps a stroke drawn while the last one saves, without moving the canvas', async () => {
    const s = drawing()
    let release = () => {}
    const plain = s.publish.getMockImplementation()!
    s.publish.mockImplementationOnce(
      () => new Promise<void>((resolve) => (release = () => resolve(plain())))
    )
    stroke(s, 400)
    await vi.waitFor(() => expect(s.publish).toHaveBeenCalledTimes(1))
    // The first is still being written when the pen lands again.
    stroke(s, 300)
    expect(s.viewer.camera).toMatchObject({ x: 0, y: 0 })
    release()
    await vi.waitFor(() => expect(inkCount(s)).toBe(2))
    expect(s.document.session.dirty).toBe(false)
    // Each stroke is its own step to take back.
    expect(s.document.session.history.undo).toBe(2)
  })
  it('keeps a stroke begun while the last one saved and finished after it was written', async () => {
    const s = drawing()
    let release = () => {}
    const plain = s.publish.getMockImplementation()!
    s.publish.mockImplementationOnce(
      () => new Promise<void>((resolve) => (release = () => resolve(plain())))
    )
    stroke(s, 400)
    await vi.waitFor(() => expect(s.publish).toHaveBeenCalledTimes(1))
    pointer(s, 'pointerdown', 40, 300, { ...pen, buttons: 1, pointerId: 5 })
    pointer(s, 'pointermove', 120, 310, { ...pen, buttons: 1, pointerId: 5 })
    release()
    await vi.waitFor(() => expect(inkCount(s)).toBe(1))
    pointer(s, 'pointerup', 200, 320, { ...pen, pointerId: 5 })
    await vi.waitFor(() => expect(inkCount(s)).toBe(2))
  })
  it('never moves the canvas with a pen, even when the canvas cannot take a stroke', () => {
    const s = drawing()
    s.document.beginDraft()
    stroke(s, 400)
    expect(s.viewer.camera).toMatchObject({ x: 0, y: 0 })
    s.document.discardDraft()
  })
  it('undoes on a tap of two fingers', async () => {
    const s = drawing()
    stroke(s, 400)
    await vi.waitFor(() => expect(inkCount(s)).toBe(1))
    pointer(s, 'pointerdown', 300, 300, { buttons: 1, pointerId: 11 })
    pointer(s, 'pointerdown', 360, 300, { buttons: 1, pointerId: 12 })
    pointer(s, 'pointerup', 300, 300, { pointerId: 11 })
    pointer(s, 'pointerup', 360, 300, { pointerId: 12 })
    await vi.waitFor(() => expect(inkCount(s)).toBe(0))
  })
})
