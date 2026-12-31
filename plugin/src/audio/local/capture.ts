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
    this.missing = false
    this.running = false
    this.filter = Resampler(sampleRate, sample => {
      this.chunk[this.offset++] = sample
      if (this.offset === this.chunk.length) this.flush()
    })
    this.port.onmessage = ({ data }) => {
      if (!data.running) this.flush()
      this.running = data.running
      if (data.finish) this.port.postMessage({ finished: true })
    }
  }
  flush() {
    if (!this.offset) return
    const pcm = this.chunk.subarray(0, this.offset)
    this.port.postMessage({ pcm }, [pcm.buffer])
    this.chunk = new Float32Array(2400)
    this.offset = 0
  }
  process(inputs) {
    const channels = inputs[0]
    if (!this.running) return true
    if (!channels?.length) {
      if (!this.missing) this.port.postMessage({ gap: true })
      this.missing = true
      return true
    }
    this.missing = false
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
  failure: () => void,
  interruption: () => void
): () => Promise<void> {
  const context = source.context as AudioContext
  let node: AudioWorkletNode | undefined
  let connected = false
  let closed = false
  let flushed: (() => void) | undefined
  let resumeTimer: number | undefined
  const configure = () => node?.port.postMessage({ running: state.value === 'recording' })
  const resume = () => {
    if (closed) return
    if (context.state === 'running') {
      win.clearTimeout(resumeTimer)
      resumeTimer = undefined
      return
    }
    if (state.value === 'recording') interruption()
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
    }: MessageEvent<{ pcm?: Float32Array; finished?: boolean; gap?: boolean }>) => {
      if (data.gap) interruption()
      if (data.pcm) push(data.pcm)
      if (data.finished) flushed?.()
    }
    source.connect(node)
    connected = true
    node.connect(context.destination)
    configure()
    resume()
  })().catch(() => {
    if (!closed) {
      close()
      failure()
    }
  })
  return async () => {
    if (node && !closed) {
      await new Promise<void>((resolve) => {
        const timer = win.setTimeout(() => {
          interruption()
          resolve()
        }, 120)
        flushed = () => {
          win.clearTimeout(timer)
          resolve()
        }
        node?.port.postMessage({ running: false, finish: true })
      })
    }
    close()
  }
}
