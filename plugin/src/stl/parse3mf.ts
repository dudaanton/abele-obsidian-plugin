import { Mesh, type Group } from 'three'
import { ThreeMFLoader } from 'three/addons/loaders/3MFLoader.js'

/** The loader assembles build items with their material and per-item transform. */
export function parseThreeMf(bytes: ArrayBuffer): Group {
  try {
    const group = new ThreeMFLoader().parse(bytes)
    let meshes = 0
    group.traverse((object) => {
      if (object instanceof Mesh) meshes++
    })
    if (!meshes) throw new Error('No build objects')
    return group
  } catch (error) {
    throw new Error(`Invalid 3MF: ${error instanceof Error ? error.message : String(error)}`)
  }
}
