import { unzipSync } from 'fflate'

export interface CoreMesh {
  position: Float32Array
  normal: Float32Array
  color: number
  colors?: Float32Array
}
export type CoreResult = { kind: 'meshes'; meshes: CoreMesh[] } | { kind: 'fallback' }
type Node = { name: string; attrs: Record<string, string>; children: Node[] }
type Transform = number[]
const identity: Transform = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]
class UnsupportedMaterial extends Error {}

function xmlTree(xml: string): Node {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('Invalid 3MF XML')
  const root: Node = { name: '', attrs: {}, children: [] }
  const stack = [root]
  const tags = /<([^<>]+)>/g
  for (const match of xml.matchAll(tags)) {
    const tag = match[1].trim()
    if (tag.startsWith('?') || tag.startsWith('!')) continue
    if (tag.startsWith('/')) {
      if (stack.length < 2 || stack.pop()?.name !== tag.slice(1).split(':').pop())
        throw new Error('Invalid 3MF XML')
      continue
    }
    const name = /^([\w:.-]+)/.exec(tag)?.[1].split(':').pop()
    if (!name) throw new Error('Invalid 3MF XML')
    const attrs: Record<string, string> = {}
    for (const attr of tag.matchAll(/([\w:.-]+)\s*=\s*(["'])(.*?)\2/g)) attrs[attr[1]] = attr[3]
    const node = { name, attrs, children: [] as Node[] }
    stack.at(-1).children.push(node)
    if (!tag.endsWith('/')) stack.push(node)
  }
  if (stack.length !== 1) throw new Error('Invalid 3MF XML')
  return root.children.find((node) => node.name === 'model') ?? root
}
const children = (node: Node | undefined, name: string): Node[] =>
  node?.children.filter((child) => child.name === name) ?? []
const child = (node: Node | undefined, name: string): Node | undefined => children(node, name)[0]
function numeric(value: string | undefined): number {
  const number = Number(value)
  if (value === undefined || !Number.isFinite(number)) throw new Error('Invalid 3MF number')
  return number
}
function transform(value?: string): Transform {
  if (!value) return identity
  const values = value.trim().split(/\s+/).map(Number)
  if (values.length !== 12 || values.some((number) => !Number.isFinite(number)))
    throw new Error('Invalid 3MF transform')
  return values
}
function apply(point: number[], matrix: Transform): number[] {
  const [x, y, z] = point
  return [
    matrix[0] * x + matrix[3] * y + matrix[6] * z + matrix[9],
    matrix[1] * x + matrix[4] * y + matrix[7] * z + matrix[10],
    matrix[2] * x + matrix[5] * y + matrix[8] * z + matrix[11],
  ]
}
function faceNormal(a: number[], b: number[], c: number[]): number[] {
  const u = b.map((value, i) => value - a[i])
  const v = c.map((value, i) => value - a[i])
  const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
  const length = Math.hypot(...n) || 1
  return n.map((value) => value / length)
}

/** DOM-free core 3MF build parser. Unsupported rich resources use the full loader. */
export function parseCoreThreeMf(bytes: ArrayBuffer): CoreResult {
  let zip: Record<string, Uint8Array>
  try {
    zip = unzipSync(new Uint8Array(bytes))
  } catch {
    throw new Error('Invalid 3MF archive')
  }
  const relation = zip['_rels/.rels'] && new TextDecoder().decode(zip['_rels/.rels'])
  const target =
    relation && /<Relationship\b[^>]*Target=["']\/?([^"']+\.model)["']/i.exec(relation)?.[1]
  const modelPath = target ?? Object.keys(zip).find((name) => name.endsWith('.model'))
  if (!modelPath || !zip[modelPath]) throw new Error('Invalid 3MF model')
  const model = xmlTree(new TextDecoder().decode(zip[modelPath]))
  const resources = child(model, 'resources')
  const build = child(model, 'build')
  if (!resources || !build) throw new Error('Invalid 3MF model')
  if (
    resources.children.some(
      (node) => !['object', 'basematerials', 'colorgroup'].includes(node.name)
    )
  )
    return { kind: 'fallback' }
  const palettes = new Map<string, number[]>()
  for (const group of resources.children.filter((node) =>
    ['basematerials', 'colorgroup'].includes(node.name)
  )) {
    const entries = group.children.filter((node) => node.name === 'base' || node.name === 'color')
    palettes.set(
      group.attrs.id,
      entries.map((node) => {
        const value = (
          group.name === 'colorgroup' ? node.attrs.color : node.attrs.displaycolor
        )?.replace(/^#/, '')
        if (!value || !/^[\da-f]{6}([\da-f]{2})?$/i.test(value))
          throw new Error('Invalid 3MF colour')
        return parseInt(value.slice(0, 6), 16)
      })
    )
  }
  const objects = new Map(children(resources, 'object').map((node) => [node.attrs.id, node]))
  const meshes: CoreMesh[] = []
  const colour = (pid: string | undefined, index: string | undefined): number => {
    if (!pid) return 0xb8bcc2
    const palette = palettes.get(pid)
    if (!palette) throw new UnsupportedMaterial('Unsupported 3MF material')
    const result = palette[Number(index ?? 0)]
    if (result === undefined) throw new Error('Invalid 3MF material index')
    return result
  }
  const expand = (id: string, transforms: Transform[], visiting: Set<string>): void => {
    if (visiting.has(id)) throw new Error('Invalid 3MF component cycle')
    const object = objects.get(id)
    if (!object) throw new Error('Invalid 3MF object reference')
    visiting.add(id)
    const components = child(object, 'components')
    if (components)
      for (const component of children(components, 'component'))
        expand(
          component.attrs.objectid,
          [transform(component.attrs.transform), ...transforms],
          visiting
        )
    const mesh = child(object, 'mesh')
    if (mesh) {
      const vertices = children(child(mesh, 'vertices'), 'vertex').map((node) => [
        numeric(node.attrs.x),
        numeric(node.attrs.y),
        numeric(node.attrs.z),
      ])
      const positions: number[] = []
      const normals: number[] = []
      const vertexColors: number[] = []
      let firstColor: number | undefined
      let mixed = false
      for (const triangle of children(child(mesh, 'triangles'), 'triangle')) {
        const points = ['v1', 'v2', 'v3'].map((key) => {
          const vertex = vertices[numeric(triangle.attrs[key])]
          if (!vertex) throw new Error('Invalid 3MF vertex reference')
          return transforms.reduce((point, matrix) => apply(point, matrix), vertex)
        })
        const normal = faceNormal(points[0], points[1], points[2])
        const pid = triangle.attrs.pid ?? object.attrs.pid
        const base = triangle.attrs.p1 ?? object.attrs.pindex
        const colors = [base, triangle.attrs.p2 ?? base, triangle.attrs.p3 ?? base].map((index) =>
          colour(pid, index)
        )
        for (let i = 0; i < 3; i++) {
          positions.push(...points[i])
          normals.push(...normal)
          const color = colors[i]
          if (firstColor === undefined) firstColor = color
          if (color !== firstColor) mixed = true
          const linear = (channel: number) => {
            const srgb = channel / 255
            return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4
          }
          vertexColors.push(
            linear((color >> 16) & 255),
            linear((color >> 8) & 255),
            linear(color & 255)
          )
        }
      }
      if (positions.length)
        meshes.push({
          position: new Float32Array(positions),
          normal: new Float32Array(normals),
          color: mixed ? 0xffffff : firstColor,
          ...(mixed ? { colors: new Float32Array(vertexColors) } : {}),
        })
    }
    visiting.delete(id)
  }
  try {
    for (const item of children(build, 'item'))
      expand(item.attrs.objectid, [transform(item.attrs.transform)], new Set())
  } catch (error) {
    if (error instanceof UnsupportedMaterial) return { kind: 'fallback' }
    throw error
  }
  if (!meshes.length) throw new Error('Invalid 3MF: no build objects')
  return { kind: 'meshes', meshes }
}
