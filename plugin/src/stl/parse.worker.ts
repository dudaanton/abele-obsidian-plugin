import { parseStl } from './parse'

self.onmessage = (event: MessageEvent<ArrayBuffer>) => {
  try {
    const { position, normal } = parseStl(event.data)
    self.postMessage({ position, normal }, { transfer: [position.buffer, normal.buffer] })
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) })
  }
}
