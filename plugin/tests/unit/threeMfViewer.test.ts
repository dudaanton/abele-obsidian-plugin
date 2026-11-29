import { describe, expect, it, vi } from 'vitest'
import { Box3, Mesh, type MeshPhongMaterial } from 'three'
import { parseThreeMf, textureCompletionManager } from '@/stl/parse3mf'
import { twoObject3mf } from '../fixtures/model3mf'
import { parseCoreThreeMf } from '@/stl/parse3mfCore'
import { strToU8, zipSync } from 'fflate'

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
  it('parses coloured build items into transferable mesh arrays', () => {
    const result = parseCoreThreeMf(twoObject3mf())
    expect(result.kind).toBe('meshes')
    if (result.kind !== 'meshes') return
    expect(result.meshes).toHaveLength(2)
    expect(result.meshes.map((mesh) => mesh.color).sort((a, b) => a - b)).toEqual([
      0x00ff00, 0xff0000,
    ])
    expect(result.meshes.map((mesh) => mesh.position[0]).sort((a, b) => a - b)).toEqual([0, 20])
  })
  it('expands component transforms and falls back for textures', () => {
    const model = `<?xml version="1.0"?><model xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources><object id="1"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/></vertices><triangles><triangle v1="0" v2="1" v3="2"/></triangles></mesh></object><object id="2"><components><component objectid="1" transform="1 0 0 0 1 0 0 0 1 5 0 0"/></components></object></resources><build><item objectid="2" transform="1 0 0 0 1 0 0 0 1 10 0 0"/></build></model>`
    const archive = (xml: string) =>
      zipSync({
        '_rels/.rels': strToU8(
          '<Relationships><Relationship Target="/3D/3dmodel.model" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>'
        ),
        '3D/3dmodel.model': strToU8(xml),
      })
    const component = parseCoreThreeMf(archive(model).buffer)
    expect(component.kind).toBe('meshes')
    if (component.kind === 'meshes') expect(component.meshes[0].position[0]).toBe(15)
    expect(
      parseCoreThreeMf(
        archive(
          model.replace(
            '<resources>',
            '<resources><texture2d id="3" path="/3D/texture.png" contenttype="image/png"/>'
          )
        ).buffer
      ).kind
    ).toBe('fallback')
  })
  it('requests a redraw after a texture load completes', () => {
    const redraw = vi.fn()
    const manager = textureCompletionManager(redraw)
    manager.itemStart('image')
    manager.itemEnd('image')
    expect(redraw).toHaveBeenCalled()
  })
  it('reads per-vertex colours from a colour group', () => {
    const model =
      '<model><resources><colorgroup id="1"><color color="#FF0000"/><color color="#00FF00"/></colorgroup><object id="2"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/></vertices><triangles><triangle v1="0" v2="1" v3="2" pid="1" p1="0" p2="1" p3="0"/></triangles></mesh></object></resources><build><item objectid="2"/></build></model>'
    const bytes = zipSync({ '3D/3dmodel.model': strToU8(model) })
    const result = parseCoreThreeMf(bytes.buffer)
    expect(result.kind).toBe('meshes')
    if (result.kind === 'meshes')
      expect(Array.from(result.meshes[0].colors ?? [])).toEqual([1, 0, 0, 0, 1, 0, 1, 0, 0])
  })
})
