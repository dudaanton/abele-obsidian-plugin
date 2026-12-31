import { watch, type Ref } from 'vue'
import type { RecorderState } from '../useRecorder'

import { createSpeechResampler } from './resampler'

const processor = `
const Resampler = ${createSpeechResampler.toString()}
class AbeleSpeechCapture extends AudioWorkletProcessor {
  constructor() {
    super()
    this.chunk = new Float32Array(2400)
    this.offset = 0
    this.generation = 0
    this.running = false
    this.filter = Resampler(sampleRate, sample => {
      this.chunk[this.offset++] = sample
      if (this.offset === this.chunk.length) this.flush()
    })
    this.port.onmessage = ({ data }) => {
      if (!data.running) this.flush()
      this.running = data.running
      this.generation = data.generation
      if (data.finish) this.port.postMessage({ finished: true })
    }
  }
  flush() {
    if (!this.offset) return
    const pcm = this.chunk.subarray(0, this.offset)
    this.port.postMessage({ generation: this.generation, pcm }, [pcm.buffer])
    this.chunk = new Float32Array(2400)
    this.offset = 0
  }
  process(inputs) {
    const channels = inputs[0]
    if (!this.running || !channels?.length) return true
    for (let i = 0; i < channels[0].length; i++) {
      let mono = 0
      for (const channel of channels) mono += channel[i]
      this.filter(mono / channels.length)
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
): () => Promise<void> {
  const context = source.context as AudioContext
  let node: AudioWorkletNode | undefined
  let connected = false
  let closed = false
  let generation = 0
  let flushed: (() => void) | undefined
  let resumeTimer: number | undefined
  const configure = () =>
    node?.port.postMessage({ generation: ++generation, running: state.value === 'recording' })
  const resume = () => {
    if (closed) return
    if (context.state === 'running') {
      win.clearTimeout(resumeTimer)
      resumeTimer = undefined
      return
    }
    if (win.document.hidden || resumeTimer !== undefined) return
    resumeTimer = win.setTimeout(fail, 1500)
    void context.resume().then(() => {
      if (!closed && context.state !== 'running') fail()
      else resume()
    }, fail)
  }
  const fail = () => {
    if (closed) return
    close()
    failure()
  }
  context.addEventListener('statechange', resume)
  win.document.addEventListener('visibilitychange', resume)
  const unwatch = watch(state, configure, { flush: 'sync' })
  const close = () => {
    closed = true
    win.clearTimeout(resumeTimer)
    flushed?.()
    unwatch()
    context.removeEventListener('statechange', resume)
    win.document.removeEventListener('visibilitychange', resume)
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
    node.port.onmessage = ({
      data,
    }: MessageEvent<{ generation: number; pcm?: Float32Array; finished?: boolean }>) => {
      if (data.finished) flushed?.()
      if (
        data.pcm &&
        (data.generation === generation ||
          (state.value === 'paused' && data.generation === generation - 1))
      )
        push(data.pcm)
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
  return async () => {
    if (node && !closed) {
      await new Promise<void>((resolve) => {
        const timer = win.setTimeout(resolve, 120)
        flushed = () => {
          win.clearTimeout(timer)
          resolve()
        }
        node?.port.postMessage({ generation, running: false, finish: true })
      })
    }
    close()
  }
}
