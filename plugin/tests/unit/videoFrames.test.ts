import { afterEach, describe, expect, it, vi } from 'vitest'
import 'obsidian'
import {
  extractFrames,
  frameSize,
  frameTimestamps,
  videoFrameOptions,
} from '@/scripting/videoFrames'

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

function media(mode = 'ready') {
  const video = document.createElement('video')
  const canvas = document.createElement('canvas')
  let presented = false
  let callback: VideoFrameRequestCallback | undefined
  const present = () => {
    presented = true
    callback?.(0, {} as VideoFrameCallbackMetadata)
  }
  const request = vi.fn((next: VideoFrameRequestCallback) => {
    callback = next
    return 1
  })
  const cancel = vi.fn(() => {
    callback = undefined
  })
  Object.defineProperties(video, {
    requestVideoFrameCallback: { value: request, configurable: true },
    cancelVideoFrameCallback: { value: cancel },
    duration: { value: mode === 'empty' ? 0 : 9 },
    videoWidth: { value: 1920 },
    videoHeight: { value: 1080 },
    readyState: { value: 2 },
    currentTime: {
      set: () => {
        presented = false
        if (mode !== 'stalled') video.dispatchEvent(new Event('seeked'))
      },
    },
  })
  const load = vi.spyOn(video, 'load').mockImplementation(() => {
    if (video.hasAttribute('src'))
      video.dispatchEvent(new Event(mode === 'codec' ? 'error' : 'loadedmetadata'))
  })
  const pause = vi.spyOn(video, 'pause').mockImplementation(() => {})
  const play = vi.spyOn(video, 'play').mockImplementation(async () => {
    if (mode === 'play-refused') throw new Error('Playback refused')
    if (mode === 'fallback') queueMicrotask(() => video.dispatchEvent(new Event('timeupdate')))
    else if (mode !== 'presentation-stalled') queueMicrotask(present)
  })
  const draw = vi.fn(() => {
    if (mode === 'needs-presentation' && !presented)
      throw new Error('Canvas drawn before a frame was presented')
  })
  vi.spyOn(canvas, 'getContext').mockReturnValue({
    drawImage: draw,
  } as unknown as CanvasRenderingContext2D)
  vi.spyOn(canvas, 'toDataURL').mockReturnValue('data:image/jpeg;base64,AQID')
  const original = document.createElement.bind(document)
  vi.spyOn(document, 'createElement').mockImplementation(((tag: string) =>
    tag === 'video'
      ? video
      : tag === 'canvas'
        ? canvas
        : original(tag)) as typeof document.createElement)
  return { video, canvas, draw, load, pause, play, present, request, cancel }
}

describe('video frame sampling', () => {
  it('spaces frames inside the duration, excluding both endpoints', () => {
    expect(frameTimestamps(9, 8)).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
    expect(frameTimestamps(0.1, 1)).toEqual([0.05])
  })
  it.each([0, NaN, Infinity, -1])('rejects unusable duration %s', (duration) => {
    expect(() => frameTimestamps(duration, 8)).toThrow(/duration/)
  })
  it('scales without upsampling and bounds tall canvas memory', () => {
    expect(frameSize(1920, 1080, 768)).toEqual({ width: 768, height: 432 })
    expect(frameSize(320, 180, 768)).toEqual({ width: 320, height: 180 })
    expect(frameSize(100, 10000, 768)).toEqual({ width: 20, height: 2048 })
  })
  it('validates options before opening a video', () => {
    expect(videoFrameOptions()).toEqual({ count: 8, maxWidth: 768, format: 'jpeg' })
    for (const count of [0, 33, 1.5, NaN])
      expect(() => videoFrameOptions({ count })).toThrow(/count/)
    expect(() => videoFrameOptions({ maxWidth: Infinity })).toThrow(/maxWidth/)
    expect(() => videoFrameOptions({ format: 'gif' as 'jpeg' })).toThrow(/format/)
  })
})

describe('native video decoding lifecycle', () => {
  it('plays inline and waits for presentation after each seek before drawing', async () => {
    const { video, play, request, draw } = media('needs-presentation')
    const frames = await extractFrames('app://sample.mp4', { count: 2 })
    expect(frames).toHaveLength(2)
    expect(video.muted).toBe(true)
    expect(video.playsInline).toBe(true)
    expect(play).toHaveBeenCalledTimes(2)
    expect(request).toHaveBeenCalledTimes(2)
    expect(draw).toHaveBeenCalledTimes(2)
  })
  it('handles synchronous metadata and seek events, draws sequentially, and releases media', async () => {
    const { video, canvas, draw, pause } = media()
    const frames = await extractFrames('app://sample.mp4', { count: 2 })
    expect(frames.map((f) => f.timestamp)).toEqual([3, 6])
    expect(frames[0]).toMatchObject({
      width: 768,
      height: 432,
      dataUrl: 'data:image/jpeg;base64,AQID',
    })
    expect(draw).toHaveBeenCalledTimes(2)
    // Pause after each presented frame, then release the decoder in the final cleanup.
    expect(pause).toHaveBeenCalledTimes(3)
    expect(video.hasAttribute('src')).toBe(false)
    expect(canvas.width).toBe(0)
  })
  it('waits for playback progress on engines without frame callbacks', async () => {
    const { video, play, draw } = media('fallback')
    Object.defineProperty(video, 'requestVideoFrameCallback', { value: undefined })
    await expect(extractFrames('app://sample.mp4', { count: 1 })).resolves.toHaveLength(1)
    expect(play).toHaveBeenCalledOnce()
    expect(draw).toHaveBeenCalledOnce()
  })
  it('reports playback refusal without returning blank frames', async () => {
    const { video, draw, cancel } = media('play-refused')
    await expect(extractFrames('app://sample.mp4')).rejects.toThrow(
      /Cannot play video.*Playback refused/
    )
    expect(draw).not.toHaveBeenCalled()
    expect(cancel).toHaveBeenCalledOnce()
    expect(video.hasAttribute('src')).toBe(false)
  })
  it.each(['timeout', 'abort'])('cleans up a pending presentation on %s', async (mode) => {
    vi.useFakeTimers()
    const { video, draw, cancel, request } = media('presentation-stalled')
    const controller = new AbortController()
    const result = expect(extractFrames('app://sample.mp4', {}, controller.signal)).rejects.toThrow(
      mode === 'timeout' ? /presentation timed out/ : /Stopped/
    )
    await vi.advanceTimersByTimeAsync(1)
    expect(request).toHaveBeenCalledOnce()
    expect(draw).not.toHaveBeenCalled()
    if (mode === 'abort') controller.abort(new Error('Stopped'))
    else await vi.advanceTimersByTimeAsync(15_000)
    await result
    expect(cancel).toHaveBeenCalledOnce()
    expect(draw).not.toHaveBeenCalled()
    expect(video.hasAttribute('src')).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })
  it.each(['codec', 'empty'])('rejects %s and releases media', async (mode) => {
    const { video, pause } = media(mode)
    await expect(extractFrames('app://sample.mp4')).rejects.toThrow(/codec|duration/)
    expect(pause).toHaveBeenCalledOnce()
    expect(video.hasAttribute('src')).toBe(false)
  })
  it('times out a seek which never signals completion', async () => {
    vi.useFakeTimers()
    const { video } = media('stalled')
    const result = expect(extractFrames('app://sample.mp4')).rejects.toThrow(/seeked timed out/)
    await vi.advanceTimersByTimeAsync(15_001)
    await result
    expect(video.hasAttribute('src')).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })
  it('aborts a pending seek without leaving timers or media alive', async () => {
    vi.useFakeTimers()
    const { video } = media('stalled')
    const controller = new AbortController()
    const pending = extractFrames('app://sample.mp4', {}, controller.signal)
    const result = expect(pending).rejects.toThrow(/Stopped/)
    await vi.advanceTimersByTimeAsync(1)
    controller.abort(new Error('Stopped'))
    await result
    expect(video.hasAttribute('src')).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })
})
