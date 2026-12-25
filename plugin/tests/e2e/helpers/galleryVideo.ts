import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect } from 'vitest'
import { evalLong } from './obsidianCli'
import { exposeToPhone } from './phone'
import { rebindFixtureListener } from './fixtureRebind'
import { onPhone } from './target'
import { shotDir } from './shots'

export async function proveGalleryVideo(marked: boolean, mode: 'preview' | 'source') {
  const clip = readFileSync(new URL('../../fixtures/video/sample-clip.mp4', import.meta.url))
  let imageReleased = false
  let earlyVideo = false
  let videoRequests = 0
  const server = createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*')
    if (req.url !== '/original') {
      res.end('ready')
      return
    }
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '')
    const video = req.headers['sec-fetch-dest'] === 'video' || !!range
    if (!video && !marked) {
      // Hold the invalid image response open so eager video requests overlap it.
      const timer = setTimeout(() => {
        imageReleased = true
        res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' })
        res.end('invalid image')
      }, 400)
      res.once('close', () => clearTimeout(timer))
      return
    }
    if (video) {
      videoRequests++
      earlyVideo ||= !marked && !imageReleased
    }
    const start = range ? Number(range[1]) : 0
    const end = range?.[2] ? Math.min(Number(range[2]), clip.length - 1) : clip.length - 1
    if (start > end) {
      res.writeHead(416, { 'Content-Range': 'bytes */' + clip.length }).end()
      return
    }
    res.setHeader('Content-Type', 'video/mp4')
    res.setHeader('Accept-Ranges', 'bytes')
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Length', end - start + 1)
    if (range) res.writeHead(206, { 'Content-Range': `bytes ${start}-${end}/${clip.length}` })
    res.end(clip.subarray(start, end + 1))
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
    const address = 'http://127.0.0.1:' + port + '/original' + (marked ? '#video&t=1' : '')
    const shots = shotDir('gallery-remote-video')
    const result = JSON.parse(
      await evalLong(
        String.raw`(async () => {
      const address = ${JSON.stringify(address)}
      const mode = ${JSON.stringify(mode)}
      const path = 'Sample gallery video ' + Date.now() + '.md'
      let leaf
      let imageFailedBeforeVideo = false
      let imageHeight
      const onError = event => {
        const image = event.target
        if (!image.matches?.('.abele-gallery img') || image.getAttribute('src') !== address) return
        const item = image.closest('[data-gallery-index]')
        imageHeight = item?.getBoundingClientRect().height
        imageFailedBeforeVideo = !item?.querySelector('video')
      }
      document.addEventListener('error', onError, true)
      const until = async predicate => {
        const end = Date.now() + 15000
        while (Date.now() < end) {
          const result = predicate()
          if (result) return result
          await new Promise(resolve => setTimeout(resolve, 50))
        }
        throw new Error('Timed out waiting for gallery video')
      }
      try {
        const layout = ${marked} ? 'grid' : 'masonry'
        const file = await app.vault.create(path, [
          '# Sample', '', '::abele-gallery{layout=' + layout + '}::', '![Sample](' + address + ')',
        ].join('\n'))
        leaf = app.workspace.getLeaf('tab')
        await leaf.setViewState({ type: 'markdown', state: { file: file.path, mode, source: false }, active: true })
        app.workspace.revealLeaf(leaf)
        if (mode === 'source') leaf.view.editor.setCursor({ line: 0, ch: 0 })
        const video = await until(() => leaf.view.containerEl.querySelector('.abele-gallery video'))
        await until(() => video.readyState >= 2 && !video.seeking && (!${marked} || video.currentTime >= 0.9))
        const initialTime = video.currentTime
        const videoHeight = video.closest('[data-gallery-index]')?.getBoundingClientRect().height
        video.muted = true
        video.playsInline = true
        await video.play()
        await until(() => video.currentTime > initialTime + 0.15)
        video.pause()
        const shots = ${JSON.stringify(shots)}
        const shot = shots + ${JSON.stringify(marked ? '/marked.png' : '/unmarked.png')}
        if (${onPhone()}) await window.__e2eHost.shot(shot)
        else {
          const fs = require('fs')
          fs.mkdirSync(shots, { recursive: true })
          const image = await require('@electron/remote').getCurrentWebContents().capturePage()
          fs.writeFileSync(shot, image.toPNG())
        }
        return { initialTime, imageFailedBeforeVideo, imageHeight, videoHeight }
      } finally {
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
      imageFailedBeforeVideo: boolean
      imageHeight: number
      videoHeight: number
    }
    expect(videoRequests).toBeGreaterThan(0)
    expect(earlyVideo).toBe(false)
    expect(result.initialTime).toBeCloseTo(marked ? 1 : 0, 1)
    if (!marked) {
      expect(result.imageFailedBeforeVideo).toBe(true)
      expect(result.imageHeight).toBeGreaterThan(0)
      expect(result.videoHeight).toBeCloseTo(result.imageHeight, 0)
    }
  } finally {
    try {
      await stop?.()
    } finally {
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  }
}
