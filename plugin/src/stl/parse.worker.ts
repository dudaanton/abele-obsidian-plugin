import { parseStl } from './parse'
import { parseCoreThreeMf } from './parse3mfCore'

self.onmessage = (event: MessageEvent<{ format: 'stl' | '3mf'; bytes: ArrayBuffer }>) => {
  try {
    if (event.data.format === '3mf') {
      const result = parseCoreThreeMf(event.data.bytes)
      self.postMessage(result, {
        transfer:
          result.kind === 'meshes'
            ? result.meshes.flatMap((mesh) => [
                mesh.position.buffer,
                mesh.normal.buffer,
                ...(mesh.colors ? [mesh.colors.buffer] : []),
              ])
            : [],
      })
    } else {
      const { position, normal } = parseStl(event.data.bytes)
      self.postMessage(
        { kind: 'meshes', meshes: [{ position, normal, color: 0xb8bcc2 }] },
        { transfer: [position.buffer, normal.buffer] }
      )
    }
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) })
  }
}
