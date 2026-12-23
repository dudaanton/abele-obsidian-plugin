export type HttpStreamFormat = 'lines' | 'ndjson' | 'sse'

export interface HttpFrame {
  id?: string
  text: string
}

const MAX_FRAME_BYTES = 64 * 1024
export class HttpFrameError extends Error {}
export class HttpIncompleteFrame extends HttpFrameError {}

/** Transport chunks can split UTF-8 characters, line endings and events. */
export class HttpFrames {
  private readonly decoder = new TextDecoder('utf-8', { fatal: true })
  private readonly encoder = new TextEncoder()
  private pending = ''
  private data: string[] = []
  private dataBytes = 0
  private id: string | undefined
  retryMs: number | undefined

  constructor(private readonly format: HttpStreamFormat) {}

  push(bytes: Uint8Array): Iterable<HttpFrame> {
    return this.consume(this.decoder.decode(bytes, { stream: true }), false)
  }

  finish(): Iterable<HttpFrame> {
    return this.consume(this.decoder.decode(), true)
  }

  private bytes(text: string): number {
    const size = this.encoder.encode(text).byteLength
    if (size > MAX_FRAME_BYTES) throw new HttpFrameError('HTTP output frame exceeds 64 KiB.')
    return size
  }

  private *consume(text: string, eof: boolean): Iterable<HttpFrame> {
    const input = this.pending + text
    const endings = /\r\n|\r|\n/g
    let start = 0
    for (const ending of input.matchAll(endings)) {
      const end = ending.index + ending[0].length
      if (!eof && ending[0] === '\r' && end === input.length) break
      const frame = this.line(input.slice(start, ending.index))
      start = end
      if (frame) yield frame
    }
    this.pending = input.slice(start)
    if (eof && this.format === 'sse' && (this.data.length || /^data(?::|$)/.test(this.pending)))
      throw new HttpIncompleteFrame('HTTP stream ended inside an SSE event.')
    if (eof && this.pending && this.format !== 'sse') {
      const frame = this.line(this.pending)
      if (frame) yield frame
    } else this.bytes(this.pending.endsWith('\r') ? this.pending.slice(0, -1) : this.pending)
  }

  private line(line: string): HttpFrame | undefined {
    this.bytes(line)
    if (this.format === 'lines') {
      return { text: line }
    }
    if (this.format === 'ndjson') {
      if (!line.trim()) return
      try {
        JSON.parse(line)
      } catch {
        throw new HttpFrameError('Malformed newline-delimited JSON.')
      }
      return { text: line }
    }
    if (!line) {
      const frame = this.data.length
        ? { ...(this.id !== undefined ? { id: this.id } : {}), text: this.data.join('\n') }
        : undefined
      this.data = []
      this.dataBytes = 0
      this.id = undefined
      return frame
    }
    const colon = line.indexOf(':')
    const field = colon < 0 ? line : line.slice(0, colon)
    const value = colon < 0 ? '' : line.slice(colon + 1).replace(/^ /, '')
    if (field === 'id' && !value.includes('\0')) this.id = value
    if (field === 'retry' && /^\d+$/.test(value)) this.retryMs = Math.min(60_000, Number(value))
    if (field === 'data') {
      this.dataBytes += this.bytes(value) + (this.data.length ? 1 : 0)
      if (this.dataBytes > MAX_FRAME_BYTES)
        throw new HttpFrameError('HTTP output frame exceeds 64 KiB.')
      this.data.push(value)
    }
  }
}
