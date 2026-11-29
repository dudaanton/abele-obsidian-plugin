import { LoadingManager, Mesh, type Group } from 'three'
import { ThreeMFLoader } from 'three/addons/loaders/3MFLoader.js'

/** The loader assembles build items with their material and per-item transform. */
export function textureCompletionManager(onTextureLoaded: () => void): LoadingManager {
  const manager = new LoadingManager()
  manager.onProgress = () => onTextureLoaded()
  manager.onLoad = () => onTextureLoaded()
  return manager
}

export function parseThreeMf(bytes: ArrayBuffer, onTextureLoaded: () => void = () => {}): Group {
  try {
    const group = new ThreeMFLoader(textureCompletionManager(onTextureLoaded)).parse(bytes)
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
