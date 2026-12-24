import { expect, it, vi } from 'vitest'
import type { CanvasGraph } from '@/canvas/core/model'
import { cards, setup } from '../helpers/canvasEditorHarness'

/** How many times a whole canvas is copied: every copy goes through its JSON. */
function copiesDuring(action: () => void): number {
  const stringify = JSON.stringify
  let copies = 0
  const spy = vi.spyOn(JSON, 'stringify').mockImplementation(((value: unknown) => {
    if (value && typeof value === 'object' && Array.isArray((value as CanvasGraph).nodes)) copies++
    return stringify(value)
  }) as typeof JSON.stringify)
  try {
    action()
  } finally {
    spy.mockRestore()
  }
  return copies
}

it('copies a canvas a few times at most for one key typed on a card', () => {
  const graph = cards()
  graph.abele = {
    ink: Array.from({ length: 50 }, (_, i) => ({
      version: 1,
      id: `sample-ink-${i}`,
      tool: 'pen',
      color: '',
      size: 2,
      points: Array.from({ length: 60 }, (_, j) => [j, 400 + i, 0.5]).flat(),
    })),
  }
  const s = setup(graph)
  s.editor['selected'] = new Set(['alpha'])
  s.editor.refresh()
  s.button('Edit card text').click()
  s.input('One')
  const typed = copiesDuring(() => s.input('One more'))
  expect(s.document.session.graph.nodes[0].text).toBe('One more')
  // Four for the edit itself, one for the view and one for the tools around it.
  expect(typed).toBeLessThanOrEqual(6)
  expect(copiesDuring(() => s.editor.refresh())).toBe(1)
  expect(copiesDuring(() => s.document.session.draftActive)).toBe(0)
})
