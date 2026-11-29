import { STLLoader } from 'three/addons/loaders/STLLoader.js'
import { validateStl } from './geometry'

export function parseStl(bytes: ArrayBuffer): { position: Float32Array; normal: Float32Array } {
  validateStl(bytes)
  const geometry = new STLLoader().parse(bytes)
  const position = geometry.getAttribute('position').array as Float32Array
  const normal = geometry.getAttribute('normal').array as Float32Array
  if (!position.length || position.some((value) => !Number.isFinite(value)))
    throw new Error('Invalid STL geometry')
  geometry.dispose()
  return { position, normal }
}
