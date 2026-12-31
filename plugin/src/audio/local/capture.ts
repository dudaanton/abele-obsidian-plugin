import { watch, type Ref } from 'vue'
import type { RecorderState } from '../useRecorder'

const processor = `
class AbeleSpeechCapture extends AudioWorkletProcessor {
  constructor() {
    super()
    this.chunk = new Float32Array(2400)
    this.offset = 0
    this.phase = 0
    this.sum = 0
    this.count = 0
    this.generation = 0
    this.running = false
    this.port.onmessage = ({ data }) => {
      this.running = data.running
      this.generation = data.generation
      this.offset = this.phase = this.sum = this.count = 0
    }
  }
  process(inputs) {
    const channels = inputs[0]
    if (!this.running || !channels?.length) return true
    for (let i = 0; i < channels[0].length; i++) {
      let mono = 0
      for (const channel of channels) mono += channel[i]
      this.sum += mono / channels.length
      this.count++
      this.phase += 16000
      if (this.phase < sampleRate) continue
      const sample = this.sum / this.count
      this.sum = this.count = 0
      while (this.phase >= sampleRate) {
        this.phase -= sampleRate
        this.chunk[this.offset++] = sample
        if (this.offset === this.chunk.length) {
          this.port.postMessage({ generation: this.generation, pcm: this.chunk }, [this.chunk.buffer])
          this.chunk = new Float32Array(2400)
          this.offset = 0
        }
      }
    }
    return true
  }
}
registerProcessor('abele-speech-capture', AbeleSpeechCapture)
`

const installed = new WeakMap<BaseAudioContext, Promise<void>>()

/** Tap the recorder's source. The graph emits silence so the microphone is never played back. */
export function captureSpeechPcm(
  win: Window & typeof window,
  source: MediaStreamAudioSourceNode,
  state: Ref<RecorderState>,
  push: (pcm: Float32Array) => void,
  failure: () => void
): () => void {
  const context = source.context
  let node: AudioWorkletNode | undefined
  let connected = false
  let closed = false
  let generation = 0
  const configure = () =>
    node?.port.postMessage({ generation: ++generation, running: state.value === 'recording' })
  const unwatch = watch(state, configure, { flush: 'sync' })
  const close = () => {
    closed = true
    unwatch()
    if (!node) return
    if (connected) source.disconnect(node)
    node.disconnect()
    node.port.close()
    node = undefined
  }
  void (async () => {
    if (!context.audioWorklet || !win.AudioWorkletNode) throw new Error('Audio worklet unavailable')
    let module = installed.get(context)
    if (module === undefined) {
      const url = win.URL.createObjectURL(new win.Blob([processor], { type: 'text/javascript' }))
      module = context.audioWorklet.addModule(url).finally(() => win.URL.revokeObjectURL(url))
      installed.set(context, module)
    }
    await module
    if (closed) return
    node = new win.AudioWorkletNode(context, 'abele-speech-capture')
    node.onprocessorerror = () => {
      close()
      failure()
    }
    node.port.onmessage = ({ data }: MessageEvent<{ generation: number; pcm: Float32Array }>) => {
      if (state.value === 'recording' && data.generation === generation) push(data.pcm)
    }
    source.connect(node)
    connected = true
    node.connect(context.destination)
    configure()
  })().catch(() => {
    if (!closed) {
      close()
      failure()
    }
  })
  return close
}
