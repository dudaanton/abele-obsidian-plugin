/**
 * Which lines make up a gallery.
 *
 * The editor and the reading-mode post-processor both draw from this, so a note must read
 * as the same galleries in both: same header, same pictures, same end of the block.
 */
import { describe, it, expect } from 'vitest'
import {
  buildImageLine,
  findGalleryBlocks,
  galleryMedia,
  parseImageLine,
  remoteGalleryFileName,
} from '@/helpers/galleryUtils'

describe('findGalleryBlocks', () => {
  it('takes the header and the embeds under it, blank lines included', () => {
    const blocks = findGalleryBlocks([
      'Intro',
      '::abele-gallery{height=320}::',
      '![[a.jpg]]',
      '',
      '![[b.jpg|the second]]',
      'Outro',
    ])

    expect(blocks).toHaveLength(1)
    expect(blocks[0]).toMatchObject({ headerLine: 1, lastLine: 4, height: 320, layout: 'grid' })
    expect(blocks[0].images.map((i) => i.path)).toEqual(['a.jpg', 'b.jpg'])
    expect(blocks[0].images[1].description).toBe('the second')
  })

  it('ends a block at the first line that is not an embed', () => {
    const [block] = findGalleryBlocks(['::abele-gallery::', '![[a.jpg]]', 'text', '![[b.jpg]]'])

    expect(block.lastLine).toBe(1)
    expect(block.images).toHaveLength(1)
  })

  it('finds every block and a header with nothing under it', () => {
    const blocks = findGalleryBlocks([
      '::abele-gallery::',
      '',
      '::abele-gallery{layout=slider}::',
      '![](https://x/y.png)',
    ])

    expect(blocks.map((b) => [b.headerLine, b.lastLine])).toEqual([
      [0, 0],
      [2, 3],
    ])
    expect(blocks[0].images).toEqual([])
    expect(blocks[1].layout).toBe('slider')
    expect(blocks[1].images[0].type).toBe('remote')
  })
})

describe('a new caption on a picture that only had a size', () => {
  const recaption = (line: string, description: string) =>
    buildImageLine({ ...parseImageLine(line)!, description })

  it.each([
    ['![[a.png|300]]', 'Harbour', '![[a.png|Harbour|300]]'],
    ['![[a.png|300x200]]', 'Harbour', '![[a.png|Harbour|300x200]]'],
    ['![[a.png|300]]', 'Harbour|500', '![[a.png|Harbour|500]]'],
    ['![[a.png|300]]', '400', '![[a.png|400]]'],
    ['![[a.png|300]]', '300', '![[a.png|300]]'],
    ['![[a.png|300]]', '', '![[a.png]]'],
    ['![[a.png|Quay]]', 'Harbour', '![[a.png|Harbour]]'],
    ['![[a.png|Quay|300]]', 'Harbour', '![[a.png|Harbour|300]]'],
  ])('%s captioned "%s" becomes %s', (line, description, expected) => {
    expect(recaption(line, description)).toBe(expected)
  })
})

it.each([
  ['original#video&t=10', 'video'],
  ['original#t=10&.WEBM', 'video'],
  ['sample.png#.mp4', 'video'],
  ['sample.mp4#image', 'image'],
  ['original#t=10', 'image'],
])('classifies a remote gallery address %s and preserves it when editing', (suffix, kind) => {
  const path = `https://media.example/e/${suffix}`
  const entry = parseImageLine(`![Caption](${path})`)!
  expect(entry.mediaType).toBe(kind)
  expect(buildImageLine({ ...entry, description: 'Edited' })).toBe(`![Edited](${path})`)
})

it.each([
  ['original#.mp4', 'application/octet-stream', 'original.mp4'],
  ['sample.png#.webm', 'video/mp4', 'sample.webm'],
  ['original#video', 'video/mp4', 'original.mp4'],
  ['original#video', 'application/octet-stream', 'original'],
])('saves remote video %s using the selected extension', (suffix, mime, name) => {
  expect(remoteGalleryFileName(`https://media.example/${suffix}`, mime)).toBe(name)
})

it.each([
  ['original#video&poster=poster', 'original', 'poster'],
  ['original#POSTER=still+frame.jpg&t=10&.MP4', 'original#t=10', 'still%20frame.jpg'],
  ['clip.mp4#poster=still%20frame.jpg', 'clip.mp4', 'still%20frame.jpg'],
  ['clip.mp4#poster=still.jpg%3Fx%3D1%26y%3D2%23part', 'clip.mp4', 'still.jpg?x=1&y=2#part'],
  ['clip.mp4#poster=', 'clip.mp4', undefined],
  ['clip.mp4#poster=data%3Aimage%2Fpng', 'clip.mp4', undefined],
  ['clip.mp4#poster=https%3A%2F%2F%5B', 'clip.mp4', undefined],
])('resolves and strips a video poster in %s', (path, src, poster) => {
  const base = 'https://media.example/sample/'
  expect(galleryMedia(base + path)).toMatchObject({
    kind: 'video',
    src: base + src,
    poster: poster ? base + poster : undefined,
  })
})

it('uses the remote filename as alt text only when the caption is empty', () => {
  const path = 'https://media.example/sample%20clip.mp4?token=sample#poster=/still.jpg'
  expect(parseImageLine(`![](${path})`)?.alt).toBe('sample clip.mp4')
  expect(parseImageLine(`![Sample caption](${path})`)?.alt).toBe('Sample caption')
  expect(parseImageLine('![](Media/sample%20clip#draft.mp4)')?.alt).toBe(
    'Media/sample%20clip#draft.mp4'
  )
})
