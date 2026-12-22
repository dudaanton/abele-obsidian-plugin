import { UiError, uiMessage } from '@/i18n/streamBErrors'
import AttentionWorker from '@/ai/chatAttention.worker?worker&inline'
import { parseChatAttention, type ChatAttentionSnapshot } from '@/ai/ChatLog'

/** One lazy worker for oversized records and legacy JSON, with a cooperative portable fallback. */
export class AttentionReader {
  private worker?: Worker
  private unavailable = false
  private disposed = false
  private nextId = 0
  private readonly pending = new Map<
    number,
    {
      resolve: (snapshot: ChatAttentionSnapshot) => void
      reject: (error: Error) => void
    }
  >()

  async read(content: string, yieldControl: () => Promise<void>): Promise<ChatAttentionSnapshot> {
    if (this.disposed) throw new UiError(uiMessage('streamB.attentionDiscoveryStopped.fc2dc9'))
    if (content.length < 256 * 1024 || this.unavailable || typeof Worker === 'undefined')
      return parseChatAttention(content, yieldControl)
    if (!this.worker) {
      try {
        this.worker = this.startWorker()
      } catch {
        this.unavailable = true
        return parseChatAttention(content, yieldControl)
      }
    }
    const worker = this.worker
    return new Promise((resolve, reject) => {
      const id = ++this.nextId
      this.pending.set(id, { resolve, reject })
      try {
        worker.postMessage({ id, content })
      } catch {
        this.stopWorker()
      }
    })
  }

  // The handlers live as long as the worker. Construct them outside read()
  // so they cannot share the postMessage callback's captured transcript.
  private startWorker(): Worker {
    const worker = new AttentionWorker()
    worker.onmessage = (
      event: MessageEvent<{
        id: number
        snapshot: ChatAttentionSnapshot
        error?: string
      }>
    ) => {
      const pending = this.pending.get(event.data.id)
      this.pending.delete(event.data.id)
      if (event.data.error) pending?.reject(new Error(event.data.error))
      else pending?.resolve(event.data.snapshot)
    }
    worker.onerror = () => this.stopWorker()
    return worker
  }

  private stopWorker(): void {
    this.worker?.terminate()
    this.worker = undefined
    this.unavailable = true
    for (const pending of this.pending.values())
      pending.reject(new UiError(uiMessage('streamBError.b1d3226846')))
    this.pending.clear()
  }
  destroy(): void {
    this.disposed = true
    this.stopWorker()
  }
}
