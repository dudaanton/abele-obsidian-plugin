import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect } from 'vitest'
import { evalLong } from './obsidianCli'
import { exposeToPhone } from './phone'
import { rebindFixtureListener } from './fixtureRebind'
import { onPhone } from './target'
import { shotDir } from './shots'
import { createFixtureTab } from './phoneFixtureWorkspace'

export async function proveGalleryVideo(
  marked: boolean,
  mode: 'preview' | 'source',
  poster = false
) {
  const clip = readFileSync(new URL('../../fixtures/video/sample-clip.mp4', import.meta.url))
  const portraitClip = poster
    ? readFileSync(new URL('../../fixtures/video/sample-portrait.mp4', import.meta.url))
    : clip
  let imageReleased = false
  let earlyVideo = false
  // A new listener may get a port that WebKit previously used for another fixture.
  // Keep the extensionless URL unique even when the reverse port is reused.
  const mediaPath = '/original/' + randomUUID()
  const mediaRequests: { method?: string; destination?: string; range?: string; video: boolean }[] =
    []
  let videoRequests = 0
  let releaseImage!: () => void
  const imageMeasured = new Promise<void>((resolve) => {
    releaseImage = resolve
  })
  const server = createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*')
    if (req.url === '/missing-poster.png') {
      res.writeHead(404).end()
      return
    }
    if (req.url === '/sample-poster.svg' || req.url === '/portrait-poster.svg') {
      const portrait = req.url === '/portrait-poster.svg'
      const width = portrait ? 90 : 160
      const height = portrait ? 160 : 90
      res.writeHead(200, { 'Content-Type': 'image/svg+xml' })
      res.end(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="${portrait ? 'teal' : 'gold'}"/></svg>`
      )
      return
    }
    if (req.url === '/viewer-picture.svg') {
      res.writeHead(200, { 'Content-Type': 'image/svg+xml' })
      res.end(
        '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="purple"/></svg>'
      )
      return
    }
    if (req.url === '/picture.png') {
      res.writeHead(200, { 'Content-Type': 'image/png' })
      res.end(
        Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL4sAAAAASUVORK5CYII=',
          'base64'
        )
      )
      return
    }
    if (req.url === mediaPath + '/measured') {
      releaseImage()
      res.writeHead(204, { 'Cache-Control': 'no-store' }).end()
      return
    }
    const isPortrait = poster && req.url === mediaPath + '/portrait'
    if (req.url !== mediaPath && !isPortrait) {
      res.end('ready')
      return
    }
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '')
    const video = req.headers['sec-fetch-dest'] === 'video' || !!range
    if (mediaRequests.length < 20) {
      mediaRequests.push({
        method: req.method,
        destination: req.headers['sec-fetch-dest']?.toString(),
        range: req.headers.range,
        video,
      })
    }
    if (!video && !marked) {
      // Hold the invalid image response open so eager video requests overlap it.
      const timer = setTimeout(() => {
        void imageMeasured.then(() => {
          if (res.destroyed) return
          imageReleased = true
          res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' })
          res.end('invalid image')
        })
      }, 400)
      res.once('close', () => clearTimeout(timer))
      return
    }
    if (video) {
      videoRequests++
      earlyVideo ||= !marked && !imageReleased
    }
    const bytes = isPortrait ? portraitClip : clip
    const start = range ? Number(range[1]) : 0
    const end = range?.[2] ? Math.min(Number(range[2]), bytes.length - 1) : bytes.length - 1
    if (start > end) {
      res.writeHead(416, { 'Content-Range': 'bytes */' + bytes.length }).end()
      return
    }
    res.setHeader('Content-Type', 'video/mp4')
    res.setHeader('Accept-Ranges', 'bytes')
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Length', end - start + 1)
    if (range) res.writeHead(206, { 'Content-Range': `bytes ${start}-${end}/${bytes.length}` })
    res.end(bytes.subarray(start, end + 1))
  })
  let stop: (() => Promise<void>) | undefined
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    let port = (server.address() as AddressInfo).port
    if (onPhone()) {
      const attempted = new Set([port])
      stop = await exposeToPhone(port, 20_000, true, async () => {
        port = await rebindFixtureListener(server, attempted)
        return port
      })
    }
    const address =
      'http://127.0.0.1:' +
      port +
      mediaPath +
      (poster ? '#video&poster=/sample-poster.svg' : marked ? '#video&t=1' : '')
    const shots = shotDir('gallery-remote-video')
    const result = JSON.parse(
      await evalLong(
        String.raw`(async () => {
      const address = ${JSON.stringify(address)}
      const mode = ${JSON.stringify(mode)}
      const poster = ${poster}
      const path = 'Sample gallery video ' + Date.now() + '.md'
      let leaf, viewer, openingVideo
      let openingReplacements = 0
      let openingStage = 'find a connected player'
      let imageFailedBeforeVideo = false
      let imageSlot, imageGeometry, videoGeometry
      const onError = event => {
        const image = event.target
        if (!image.matches?.('.abele-gallery img') || image.getAttribute('src') !== address) return
        const item = image.closest('[data-gallery-index]')
        if (item === imageSlot && !item.querySelector('video')) imageFailedBeforeVideo = true
      }
      document.addEventListener('error', onError, true)
      // A note keeps its hidden editor beside the reading view, with a gallery of its own in it.
      const galleryVideo = () => {
        const found = [...(leaf?.view.containerEl.querySelectorAll('.abele-gallery video') ?? [])]
        return found.find(video => video.getClientRects().length > 0) ?? found[0]
      }
      const size = element => {
        const box = element?.getBoundingClientRect()
        return box ? { width: box.width, height: box.height } : null
      }
      const playerState = video => {
        const slide = video?.closest('[data-gallery-index]')
        const track = slide?.closest('.abele-gallery__slider')
        return {
          found: !!video, connected: !!video?.isConnected,
          videoSize: size(video), slideSize: size(slide), trackSize: size(track),
          scrollLeft: track?.scrollLeft, scrollWidth: track?.scrollWidth,
          slideIndex: slide?.dataset.galleryIndex,
          activeSlide: track?.clientWidth ? Math.round(Math.abs(track.scrollLeft) / track.clientWidth) : null,
          videoActive: track?.parentElement?.classList.contains('abele-gallery__slider-wrap--video'),
          readyState: video?.readyState, currentTime: video?.currentTime, seeking: video?.seeking,
        }
      }
      const diagnostic = () => JSON.stringify({
        openingStage, openingReplacements, imageGeometry, videoGeometry, opening: playerState(openingVideo),
        gallery: playerState(galleryVideo()), viewer: playerState(viewer?.querySelector('video')),
      })
      const until = async (step, predicate) => {
        const end = Date.now() + 15000
        while (Date.now() < end) {
          const result = predicate()
          if (result) return result
          await new Promise(resolve => setTimeout(resolve, 50))
        }
        throw new Error('Timed out at ' + step + ': ' + diagnostic())
      }
      const requireGalleryVideo = (video, step) => {
        if (!video.isConnected || galleryVideo() !== video)
          throw new Error('Gallery video was replaced at ' + step + ': ' + diagnostic())
      }
      try {
        const layout = poster ? 'grid' : ${marked} ? 'slider' : 'masonry'
        const file = await app.vault.create(path, [
          '# Sample', '', '::abele-gallery{layout=' + layout + '}::', '![Sample](' + address + ')',
          '![Picture](' + new URL(poster ? '/viewer-picture.svg' : '/picture.png', address).href + ')',
          ...(poster ? [
            '![Broken poster](' + address.replace('sample-poster.svg', 'missing-poster.png') + ')',
            '', '::abele-gallery{layout=masonry}::',
            '![Portrait](' + address.replace('#video', '/portrait#video').replace('sample-poster.svg', 'portrait-poster.svg') + ')',
            '![Landscape](' + address + ')',
          ] : []),
        ].join('\n'))
        leaf = (${createFixtureTab})(app.workspace)
        await leaf.setViewState({ type: 'markdown', state: { file: file.path, mode, source: false }, active: true })
        app.workspace.revealLeaf(leaf)
        if (mode === 'source') leaf.view.editor.setCursor({ line: 0, ch: 0 })
        if (!${marked}) {
          const image = await until('measure the visible image slot before releasing the image error', () =>
            [...leaf.view.containerEl.querySelectorAll('.abele-gallery img')].find(element => {
              if (element.getAttribute('src') !== address) return false
              const slot = element.closest('[data-gallery-index]')
              const rect = slot?.getBoundingClientRect()
              return rect?.width > 0 && rect.height > 0 && element.getClientRects().length > 0
            })
          )
          imageSlot = image.closest('[data-gallery-index]')
          imageGeometry = { slot: size(imageSlot), image: size(image) }
          const response = await fetch(address + '/measured')
          if (!response.ok) throw Error('Could not release the measured image fixture')
        }
        let stableSince = 0
        let initialSliderScroll
        const video = await until('settle the gallery and seek the video', () => {
          const current = galleryVideo()
          if (!current?.isConnected) {
            openingStage = 'find a connected player'
            stableSince = 0
            return
          }
          const item = current.closest('[data-gallery-index]')
          const track = item?.closest('.abele-gallery__slider')
          if (current !== openingVideo || !stableSince) {
            if (openingVideo && openingVideo !== current) openingReplacements++
            openingVideo = current
            stableSince = Date.now()
            initialSliderScroll = track?.scrollLeft
            if (track) item.scrollIntoView({ behavior: 'instant', block: 'nearest', inline: 'center' })
            return
          }
          if (track) {
            openingStage = 'centre the video slide'
            const box = item.getBoundingClientRect()
            const viewport = track.getBoundingClientRect()
            if (box.width <= 0 || Math.abs(box.left + box.right - viewport.left - viewport.right) >= 2) return
          }
          openingStage = 'wait for playback readiness and a stable element'
          if (poster) return current.poster.endsWith('/sample-poster.svg') && current.paused && current
          if (Date.now() - stableSince >= 350 && current.readyState >= 2 && !current.seeking &&
              (!${marked} || current.currentTime >= 0.9) && current.getBoundingClientRect().height > 0) return current
        })
        requireGalleryVideo(video, 'before playback')
        const shots = ${JSON.stringify(shots)}
        if (${onPhone()} && !${marked}) await window.__e2eHost.shot(shots + '/unmarked-before-play.png')
        const capture = async name => {
          const output = shots + '/' + name + '-' + mode + '.png'
          if (${onPhone()}) await window.__e2eHost.shot(output)
          else {
            const fs = require('fs')
            fs.mkdirSync(shots, { recursive: true })
            const image = await require('@electron/remote').getCurrentWebContents().capturePage()
            fs.writeFileSync(output, image.toPNG())
          }
        }
        if (poster) {
          const broken = video.closest('.abele-gallery').querySelector('[data-gallery-index="2"] video')
          broken.scrollIntoView({ block: 'nearest' })
          await until('decode a first frame after the poster request fails', () =>
            !broken.poster && !broken.hasAttribute('data-gallery-poster') && broken.src.endsWith('#t=0.001') && broken.readyState >= 2
          )
          video.scrollIntoView({ block: 'nearest' })
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const visible = element => {
            const rect = element.getBoundingClientRect()
            if (rect.width <= 0 || rect.height <= 0) return false
            for (let ancestor = element; ancestor; ancestor = ancestor.parentElement) {
              const style = getComputedStyle(ancestor)
              const bounds = ancestor.getBoundingClientRect()
              if (style.display !== 'contents' && style.display !== 'inline' &&
                  (bounds.width <= 0 || bounds.height <= 0)) return false
              if (style.display === 'none' || style.visibility !== 'visible' ||
                  Number(style.opacity) === 0 || style.contentVisibility === 'hidden') return false
            }
            return document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2) === element
          }
          await until('show the failed-poster player and its controls', () => broken.controls && visible(broken))
          if (!${onPhone()}) {
            const picture = video.closest('.abele-gallery').querySelector('img[alt="Picture"]')
            await until('show the picture between the players', () => picture.complete && visible(picture))
            const wc = require('@electron/remote').getCurrentWebContents()
            for (const [element, name] of [[broken, 'failed-poster video'], [picture, 'middle picture']]) {
              const rect = element.getBoundingClientRect()
              const sample = await wc.capturePage({
                x: Math.floor(rect.left + rect.width / 4),
                y: Math.floor(rect.top + rect.height / 4),
                width: Math.max(1, Math.floor(rect.width / 2)),
                height: Math.max(1, Math.floor(rect.height / 4)),
              })
              const pixels = sample.toBitmap()
              let hasColor = false
              for (let i = 0; i + 3 < pixels.length; i += 4) {
                if (Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) -
                    Math.min(pixels[i], pixels[i + 1], pixels[i + 2]) > 40) {
                  hasColor = true
                  break
                }
              }
              if (!hasColor) throw new Error('No fixture color painted for ' + name)
            }
          }
          await capture('poster-grid')
          const masonry = await until('find the visible masonry gallery', () =>
            [...leaf.view.containerEl.querySelectorAll('.abele-gallery__masonry')].find(
              element => element.getClientRects().length && element.querySelectorAll('video').length === 2
            )
          )
          masonry.scrollIntoView({ block: 'center' })
          const [portrait, landscape] = masonry.querySelectorAll('video')
          const ratio = player => player.offsetWidth / player.offsetHeight
          await until('size both players to their posters', () =>
            Math.abs(ratio(portrait) - 9 / 16) < 0.02 &&
            Math.abs(ratio(landscape) - 16 / 9) < 0.02 &&
            Math.abs(portrait.getBoundingClientRect().left - landscape.getBoundingClientRect().left) > 10
          )
          await capture('poster-masonry')
          const originalSize = size(portrait)
          await portrait.play()
          portrait.pause()
          const playbackSize = size(portrait)
          if (originalSize.width !== playbackSize.width || originalSize.height !== playbackSize.height)
            throw new Error('Portrait player resized when video metadata arrived')
          video.scrollIntoView({ block: 'nearest' })
        }
        const initialTime = video.currentTime
        const slide = video.closest('[data-gallery-index]')
        videoGeometry = { slot: size(slide), video: size(video), sameSlot: slide === imageSlot }
        const slider = video.closest('.abele-gallery__slider-wrap')
        const track = slider?.querySelector('.abele-gallery__slider')
        video.muted = true
        video.playsInline = true
        let started = false, playError
        void video.play().then(() => { started = true }, error => { playError = error })
        await until('start playback', () => {
          requireGalleryVideo(video, 'start playback')
          if (playError) throw new Error('Video play failed: ' + playError + ': ' + diagnostic())
          return started
        })
        await until('observe playback progress', () => {
          requireGalleryVideo(video, 'observe playback progress')
          return video.currentTime > initialTime + 0.15
        })
        video.pause()
        let painted = false
        requestAnimationFrame(() => requestAnimationFrame(() => { painted = true }))
        await until('measure slider clearance after paint', () => {
          requireGalleryVideo(video, 'measure slider clearance after paint')
          return painted
        })
        let sliderControlGap = null
        let sliderState = null
        if (slider) {
          const videoBox = video.getBoundingClientRect()
          const strips = [...slider.querySelectorAll('.abele-gallery__slider-nav')]
          if (strips.length !== 2) throw new Error('Expected both slider navigation strips')
          sliderState = {
            initialScrollLeft: initialSliderScroll,
            scrollLeft: track.scrollLeft,
            videoActive: slider.classList.contains('abele-gallery__slider-wrap--video'),
            videoHeight: videoBox.height,
            stripBottom: strips.map(strip => getComputedStyle(strip).bottom),
          }
          sliderControlGap = Math.min(...strips.map(strip => videoBox.bottom - strip.getBoundingClientRect().bottom))
        }
        const shot = shots + ${JSON.stringify(poster ? '/poster-playing.png' : marked ? '/marked.png' : '/unmarked.png')}
        if (${onPhone()}) await window.__e2eHost.shot(shot)
        else {
          const fs = require('fs')
          fs.mkdirSync(shots, { recursive: true })
          const image = await require('@electron/remote').getCurrentWebContents().capturePage()
          fs.writeFileSync(shot, image.toPNG())
        }
        requireGalleryVideo(video, 'open the viewer')
        const gallery = video.closest('.abele-gallery')
        gallery.querySelector('img[alt="Picture"]').click()
        const previous = await until('open the gallery viewer', () => {
          viewer = document.querySelector('.abele-gallery-viewer')
          const button = viewer?.querySelector('.abele-gallery-viewer__nav--prev')
          return button?.isConnected && button
        })
        previous.click()
        const viewerVideo = await until('load the viewer video', () => {
          const current = viewer?.querySelector('video')
          return current?.isConnected && (poster ? current.poster.endsWith('/sample-poster.svg') && current.paused : current.readyState >= 1) && current
        })
        if (!viewerVideo.isConnected) throw new Error('Viewer video detached before measurement: ' + diagnostic())
        if (poster) {
          const title = viewer.closest('.modal')?.querySelector('.modal-title')?.textContent?.trim()
          if (title !== new URL(address).pathname.split('/').pop()) throw new Error('Unexpected viewer title: ' + title)
          await capture('poster-viewer')
        }
        const frame = viewerVideo.closest('.abele-gallery-viewer__image-wrap').getBoundingClientRect()
        const box = viewerVideo.getBoundingClientRect()
        const frameSize = { width: frame.width, height: frame.height }
        const frameInset = Math.max(
          Math.abs(frame.left - box.left), Math.abs(frame.top - box.top),
          Math.abs(frame.right - box.right), Math.abs(frame.bottom - box.bottom)
        )
        return {
          initialTime, imageFailedBeforeVideo, imageGeometry, videoGeometry, sliderControlGap, sliderState,
          frameSize, frameInset, videoFit: getComputedStyle(viewerVideo).objectFit, openingReplacements,
        }
      } finally {
        viewer?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        document.removeEventListener('error', onError, true)
        leaf?.detach()
        const file = app.vault.getAbstractFileByPath(path)
        if (file) await app.vault.delete(file, true)
      }
    })()`,
        90_000
      )
    ) as {
      initialTime: number
      openingReplacements: number
      imageFailedBeforeVideo: boolean
      imageGeometry?: { slot: { width: number; height: number } }
      videoGeometry: { slot: { width: number; height: number }; sameSlot: boolean }
      sliderControlGap: number | null
      sliderState: {
        initialScrollLeft: number
        scrollLeft: number
        videoActive: boolean
        videoHeight: number
        stripBottom: string[]
      } | null
      frameSize: { width: number; height: number }
      frameInset: number
      videoFit: string
    }
    const requestEvidence = JSON.stringify({ imageReleased, videoRequests, mediaRequests })
    expect(videoRequests, requestEvidence).toBeGreaterThan(0)
    expect(earlyVideo, requestEvidence).toBe(false)
    expect(result.initialTime).toBeCloseTo(marked && !poster ? 1 : 0, 1)
    expect(result.frameSize.width).toBeGreaterThan(0)
    expect(result.frameSize.height).toBeGreaterThan(0)
    expect(result.frameInset).toBeLessThan(2)
    expect(result.videoFit).toBe('contain')
    if (result.openingReplacements)
      console.info('Gallery video elements replaced before playback:', result.openingReplacements)
    if (marked && !poster) {
      const state = JSON.stringify(result.sliderState)
      expect(result.sliderState?.videoActive, state).toBe(true)
      expect(result.sliderState?.videoHeight, state).toBeGreaterThan(0)
      expect(result.sliderControlGap, state).toBeGreaterThanOrEqual(32)
    }
    if (!marked) {
      const geometry = JSON.stringify({ image: result.imageGeometry, video: result.videoGeometry })
      expect(result.imageFailedBeforeVideo, geometry).toBe(true)
      expect(result.imageGeometry?.slot.height, geometry).toBeGreaterThan(0)
      expect(result.videoGeometry.slot.height, geometry).toBeCloseTo(
        result.imageGeometry!.slot.height,
        0
      )
    }
  } finally {
    releaseImage()
    try {
      await stop?.()
    } finally {
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  }
}
