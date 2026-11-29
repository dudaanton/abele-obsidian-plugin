import { describe, expect, it } from 'vitest'
import { Box3, Mesh, type MeshPhongMaterial } from 'three'
import { parseThreeMf } from '@/stl/parse3mf'
import { twoObject3mf } from '../fixtures/model3mf'

describe('3MF build', () => {
  it('keeps every build item, its material colour and its placement', () => {
    const group = parseThreeMf(twoObject3mf())
    const meshes: Mesh[] = []
    group.traverse((object) => {
      if (object instanceof Mesh) meshes.push(object)
    })
    expect(meshes).toHaveLength(2)
    expect(new Box3().setFromObject(group).getSize(group.position.clone()).x).toBe(21)
    expect(
      meshes.map((mesh) => (mesh.material as MeshPhongMaterial).color.getHexString()).sort()
    ).toEqual(['00ff00', 'ff0000'])
  })
  it('rejects a damaged archive with a clear error', () => {
    expect(() => parseThreeMf(new Uint8Array([1, 2, 3]).buffer)).toThrow('Invalid 3MF')
  })
})
