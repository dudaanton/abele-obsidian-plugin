export interface VideoFrameOptions {
  count?: number
  maxWidth?: number
  format?: 'jpeg' | 'webp' | 'png'
}

export interface VideoFrame {
  dataUrl: string
  timestamp: number
  width: number
  height: number
}

export function videoFrameOptions(options: VideoFrameOptions = {}) {
  const { count = 8, maxWidth = 768, format = 'jpeg' } = options
  if (!Number.isInteger(count) || count < 1 || count > 32)
    throw new Error('Video frame count must be an integer from 1 to 32')
  if (!Number.isInteger(maxWidth) || maxWidth < 1 || maxWidth > 2048)
    throw new Error('Video frame maxWidth must be an integer from 1 to 2048')
  if (!['jpeg', 'webp', 'png'].includes(format))
    throw new Error('Video frame format must be jpeg, webp or png')
  return { count, maxWidth, format }
}

export function frameTimestamps(duration: number, count: number): number[] {
  if (!Number.isFinite(duration) || duration <= 0)
    throw new Error('Video has no finite positive duration')
  videoFrameOptions({ count })
  return Array.from({ length: count }, (_, i) => (duration * (i + 1)) / (count + 1))
}

export function frameSize(width: number, height: number, maxWidth: number) {
  if (![width, height].every((n) => Number.isFinite(n) && n > 0))
    throw new Error('Video has no usable dimensions')
  const scale = Math.min(1, maxWidth / width, 2048 / height)
  return {
    width: Math.max(1, Math.floor(width * scale)),
    height: Math.max(1, Math.floor(height * scale)),
  }
}

/** Register before loading/seeking: cached media can deliver its event immediately. */
function videoEvent(
  video: HTMLVideoElement,
  event: string,
  start: () => void,
  signal: AbortSignal
) {
  return new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      window.clearTimeout(timer)
      video.removeEventListener(event, done)
      video.removeEventListener('error', failed)
      signal.removeEventListener('abort', aborted)
    }
    const done = () => {
      cleanup()
      resolve()
    }
    const failed = () => {
      cleanup()
      reject(new Error('Cannot decode video: unreadable file or unsupported codec'))
    }
    const aborted = () => {
      cleanup()
      reject(signal.reason instanceof Error ? signal.reason : new Error('Video extraction stopped'))
    }
    const timer = window.setTimeout(() => {
      cleanup()
      reject(new Error(`Video ${event} timed out: unreadable file or unsupported codec`))
    }, 15_000)
    video.addEventListener(event, done)
    video.addEventListener('error', failed)
    signal.addEventListener('abort', aborted, { once: true })
    if (signal.aborted) {
      aborted()
      return
    }
    try {
      start()
    } catch (error) {
      cleanup()
      reject(error instanceof Error ? error : new Error('Cannot load or seek video'))
    }
  })
}

/** Native resource URL avoids buffering the entire source video in JavaScript. */
export async function extractFrames(
  source: string,
  options: VideoFrameOptions = {},
  signal = new AbortController().signal
): Promise<VideoFrame[]> {
  const { count, maxWidth, format } = videoFrameOptions(options)
  signal.throwIfAborted()
  const video = createEl('video')
  const canvas = createEl('canvas')
  video.muted = true
  video.playsInline = true
  video.preload = 'metadata'
  video.crossOrigin = 'anonymous'
  try {
    await videoEvent(
      video,
      'loadedmetadata',
      () => {
        video.src = source
        video.load()
      },
      signal
    )
    const timestamps = frameTimestamps(video.duration, count)
    const size = frameSize(video.videoWidth, video.videoHeight, maxWidth)
    canvas.width = size.width
    canvas.height = size.height
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Video extraction requires a canvas context')
    const frames: VideoFrame[] = []
    for (const timestamp of timestamps) {
      await videoEvent(
        video,
        'seeked',
        () => {
          video.currentTime = timestamp
        },
        signal
      )
      signal.throwIfAborted()
      if (video.readyState < 2) throw new Error('Video seek completed without a decoded frame')
      context.drawImage(video, 0, 0, size.width, size.height)
      const dataUrl = canvas.toDataURL(`image/${format}`, 0.8)
      if (!dataUrl.startsWith(`data:image/${format};`))
        throw new Error(`Video frame format ${format} is not supported on this platform`)
      frames.push({ dataUrl, timestamp, ...size })
    }
    return frames
  } finally {
    video.pause()
    video.removeAttribute('src')
    video.load()
    canvas.width = 0
    canvas.height = 0
  }
}
