import { createRuntime } from './render'
import type { SceneGeometry } from './geometry'

const runtimes = new WeakMap<Document, ReturnType<typeof createRuntime>>()

export async function sceneRenderer(doc: Document) {
  const module = await import('virtual:stl-runtime')
  return {
    attach(host: HTMLElement, data: SceneGeometry, onExit: () => void) {
      let runtime = runtimes.get(doc)
      if (!runtime) {
        runtime = createRuntime(doc, module, () => runtimes.delete(doc))
        runtimes.set(doc, runtime)
      }
      return runtime.attach(host, data, onExit)
    },
  }
}
