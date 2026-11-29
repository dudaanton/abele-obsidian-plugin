import { describe, expect, it } from 'vitest'
import { fitDistance, validateStl } from '@/stl/geometry'
import { parseStl } from '@/stl/parse'

const triangle = (ascii: boolean): ArrayBuffer => {
  if (ascii)
    return new TextEncoder().encode(
      'solid sample\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid sample'
    ).buffer
  const bytes = new ArrayBuffer(84 + 50)
  const data = new DataView(bytes)
  data.setUint32(80, 1, true)
  data.setFloat32(84 + 12 + 12, 1, true)
  data.setFloat32(84 + 12 + 24 + 4, 1, true)
  return bytes
}

describe('STL geometry', () => {
  it('accepts binary and ASCII triangles and rejects truncated binary input', () => {
    expect(validateStl(triangle(false))).toBe('binary')
    expect(validateStl(triangle(true))).toBe('ascii')
    expect(() => validateStl(triangle(false).slice(0, 90))).toThrow('Invalid STL')
  })
  it('parses positions and normals from both STL encodings', () => {
    for (const ascii of [false, true]) {
      const mesh = parseStl(triangle(ascii))
      expect(mesh.position).toHaveLength(9)
      expect(mesh.normal).toHaveLength(9)
    }
  })
  it('fits a mesh of any size in the available perspective viewport', () => {
    expect(fitDistance(10, 45, 1)).toBeGreaterThan(12)
    expect(fitDistance(10, 45, 0.5)).toBeGreaterThan(fitDistance(10, 45, 1))
    expect(fitDistance(0, 45, 1)).toBeGreaterThan(0)
    const visibleHeight = 2 * fitDistance(10, 45, 1) * Math.tan((45 * Math.PI) / 360)
    expect(10 / visibleHeight).toBeGreaterThan(0.75)
  })
})
