import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { frameProbe } from '../fixtures/video/frameProbe'
import { evalAsync } from './helpers/githubLive'
import { hasTestApi, isObsidianRunning, phoneEntry, reloadApp } from './helpers/obsidianCli'
import { onPhone, targets } from './helpers/target'

targets('desktop', 'phone')
const available = isObsidianRunning() && hasTestApi()
const clip = readFileSync(new URL('../fixtures/video/sample-clip.mp4', import.meta.url)).toString(
  'base64'
)

describe.runIf(available)('in-memory script video frames', () => {
  for (const device of onPhone() ? ['phone'] : ['desktop', 'emulated phone']) {
    it(`decodes vault frames and hands images to a fake provider on ${device}`, async () => {
      if (device === 'emulated phone') await reloadApp(phoneEntry(390, 844))
      try {
        const result = evalAsync<{
          reply: string
          error: string
          count: number
          timestamps: number[]
          sizes: number[][]
          pixels: number[]
          pixelStats: Array<{
            index: number
            timestamp: number
            width: number
            height: number
            uniqueValues: number
            min: number
            max: number
            opaquePixels: number
            nonBlackPixels: number
          }>
          distinct: number
          imagesMatch: boolean
          png: boolean
          unchanged: boolean
        }>(frameProbe(clip, `sample-clip-${randomUUID()}.mp4`), 120_000)
        console.info('Video frame pixel stats', JSON.stringify(result.pixelStats))
        expect(result.reply).toBe('Frames received')
        expect(result.error).toMatch(/model.*supports images/i)
        expect(result.count).toBe(3)
        expect(result.timestamps).toEqual([0.75, 1.5, 2.25])
        expect(result.sizes).toEqual([
          [32, 24],
          [32, 24],
          [32, 24],
        ])
        expect(result.pixelStats).toHaveLength(3)
        expect(result.pixels).toHaveLength(3)
        for (const [index, colors] of result.pixels.entries())
          expect(colors, JSON.stringify(result.pixelStats[index])).toBeGreaterThan(16)
        expect(result.distinct).toBeGreaterThan(1)
        expect(result.imagesMatch).toBe(true)
        expect(result.png).toBe(true)
        expect(result.unchanged).toBe(true)
      } finally {
        if (device === 'emulated phone') await reloadApp('app.emulateMobile(false)')
      }
    }, 180_000)
  }
})
