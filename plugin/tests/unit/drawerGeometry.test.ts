import { describe, expect, it } from 'vitest'
import { drawerGeometryReady } from '../e2e/helpers/drawerGeometry'

describe('drawer geometry readiness', () => {
  it('accepts settled desktop sidebar geometry without a phone drawer ancestor', () => {
    expect(drawerGeometryReady({ stable: 3, active: false }, false)).toBe(true)
  })

  it('requires the active drawer for a phone view', () => {
    expect(drawerGeometryReady({ stable: 3, active: false }, true)).toBe(false)
    expect(drawerGeometryReady({ stable: 3, active: true }, true)).toBe(true)
  })
})
