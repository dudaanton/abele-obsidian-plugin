import type { Directive, DirectiveBinding } from 'vue'
import { videoPlaybackUrl } from './galleryUtils'

interface VideoSource {
  src?: string | null
  poster?: string
}

const cleanup = new WeakMap<HTMLVideoElement, () => void>()

function setSource(video: HTMLVideoElement, { value, oldValue }: DirectiveBinding<VideoSource>) {
  if (oldValue?.src === value.src && oldValue?.poster === value.poster && oldValue) return
  cleanup.get(video)?.()
  video.removeAttribute('poster')

  const { src, poster } = value
  const plainPlayer = () => {
    video.preload = 'metadata'
    const playback = videoPlaybackUrl(src)
    if (playback) video.setAttribute('src', playback)
    else video.removeAttribute('src')
  }
  if (!src || !poster) {
    plainPlayer()
    return
  }

  video.preload = 'none'
  video.setAttribute('src', src)
  let observer: IntersectionObserver | undefined
  let image: HTMLImageElement | undefined
  const load = () => {
    if (image) return
    observer?.disconnect()
    image = video.ownerDocument.win.createEl('img')
    image.onload = () => {
      if (!video.played.length && video.paused) video.setAttribute('poster', poster)
    }
    image.onerror = () => {
      console.debug('Gallery video poster failed to load')
      if (!video.played.length && video.paused) plainPlayer()
    }
    image.src = poster
  }
  const Observer = video.ownerDocument.defaultView?.IntersectionObserver
  if (Observer) {
    observer = new Observer((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) load()
    })
    observer.observe(video)
  } else {
    load()
  }

  cleanup.set(video, () => {
    observer?.disconnect()
    if (image) {
      image.onload = null
      image.onerror = null
    }
    cleanup.delete(video)
  })
}

export const vGalleryVideo: Directive<HTMLVideoElement, VideoSource> = {
  mounted: setSource,
  updated: setSource,
  beforeUnmount: (video) => cleanup.get(video)?.(),
}
