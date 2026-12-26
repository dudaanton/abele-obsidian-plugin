import { buildScene, type SceneSpec } from './geometry'

self.onmessage = ({ data }: MessageEvent<SceneSpec>) => {
  try {
    const scene = buildScene(data)
    self.postMessage({ scene }, { transfer: [scene.lines.buffer, scene.triangles.buffer] })
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) })
  }
}
