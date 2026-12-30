/** @vitest-environment node */

import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('drawing touch policy', () => {
  const styles = readFileSync(new URL('../../src/styles.css', import.meta.url), 'utf8')
  const surfaces =
    '.abele-mermaid__frame, .abele-scene-view, .abele-lecture-frame, .abele-chart-export-target'

  it('suppresses selection and native callouts without blocking scroll', () => {
    const rule = styles.split(`:is(${surfaces}) {`)[1]?.split('}')[0]
    expect(rule).toContain('-webkit-touch-callout: none;')
    expect(rule).toContain('user-select: none;')
    expect(rule).not.toContain('touch-action')
  })

  it('routes picture gestures to the drawing and disables native image dragging', () => {
    const rule = styles.split(`:is(${surfaces}) :is(img, svg image) {`)[1]?.split('}')[0]
    expect(rule).toContain('pointer-events: none;')
    expect(rule).toContain('-webkit-user-drag: none;')
    const renderer = readFileSync(new URL('../../src/scene3d/render.ts', import.meta.url), 'utf8')
    expect(renderer).toMatch(/image\.className = 'abele-scene-picture'\s+image\.draggable = false/)
  })
})
