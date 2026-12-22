import { describe, expect, it } from 'vitest'
import { createServer, type RequestListener, type Server } from 'node:http'
import {
  evalLong,
  evalRaw,
  hasTestApi,
  isObsidianRunning,
  reloadApp,
  restoreDesktopWindow,
} from './helpers/obsidianCli'
import { approvalScript } from './helpers/approvalFlowScript'
import { onPhone, targets } from './helpers/target'
import { exposeToPhone } from './helpers/phone'
import { rebindFixtureListener } from './helpers/fixtureRebind'

targets('desktop', 'phone')
const png =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL4sAAAAASUVORK5CYII='
const json = '{\n  "sample": 9007199254740993\n}\n'

async function listen(handler: RequestListener): Promise<{ server: Server; port: number }> {
  const server = createServer(handler)
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing fixture port')
  return { server, port: address.port }
}

it.runIf(onPhone())(
  'preserves image and JSON bytes through the real native bridge',
  async () => {
    const hops: string[] = []
    const servers: Server[] = []
    const stops: Array<() => Promise<void>> = []
    try {
      const target = await listen((request, response) => {
        if (request.url?.includes('signed=sample'))
          hops.push(request.headers.authorization ? 'leaked key' : 'signed redirect')
        response.writeHead(200, { 'Content-Type': 'image/png' })
        response.end(Buffer.from(png, 'base64'))
      })
      servers.push(target.server)
      const source = await listen((request, response) => {
        response.setHeader('Access-Control-Allow-Origin', '*')
        response.setHeader('Access-Control-Allow-Headers', 'Authorization')
        response.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS')
        response.setHeader('Access-Control-Allow-Private-Network', 'true')
        if (request.method === 'OPTIONS' || request.url === '/') {
          response.end('ready')
          return
        }
        hops.push(request.headers.authorization ? 'authenticated' : 'missing key')
        if (request.url === '/sample.json') {
          response.writeHead(200, { 'Content-Type': 'application/json' })
          response.end(json)
        } else {
          response.writeHead(302, {
            Location: 'http://127.0.0.1:' + target.port + '/image.png?signed=sample',
          })
          response.end()
        }
      })
      servers.push(source.server)
      const attempted = new Set([target.port, source.port])
      for (const endpoint of [target, source]) {
        stops.push(
          await exposeToPhone(endpoint.port, 20_000, true, async () => {
            endpoint.port = await rebindFixtureListener(endpoint.server, attempted)
            return endpoint.port
          })
        )
      }
      const report = JSON.parse(
        await evalLong(
          approvalScript('phone-redirect', true, 'http://127.0.0.1:' + source.port),
          180_000
        )
      )
      expect(report.error).toBeUndefined()
      expect(report.bytes).toEqual([png, png, png, Buffer.from(json).toString('base64')])
      expect(hops).toEqual([
        'authenticated',
        'signed redirect',
        'authenticated',
        'signed redirect',
        'authenticated',
        'signed redirect',
        'authenticated',
        'authenticated',
      ])
      console.info(report.shots)
    } finally {
      await Promise.allSettled(stops.map((stop) => stop()))
      await Promise.all(
        servers.map((server) => {
          server.closeAllConnections()
          return new Promise<void>((resolve) => server.close(() => resolve()))
        })
      )
    }
  },
  240_000
)

describe('saved-key download redirects', () => {
  it.skipIf(onPhone()).each(['desktop', 'mobile'])(
    '%s downloads across two local origins with one consent and strips the key',
    async (screen) => {
      expect(isObsidianRunning() && hasTestApi()).toBe(true)
      try {
        if (screen === 'mobile') {
          await reloadApp('app.emulateMobile(true)')
          evalRaw("require('@electron/remote').getCurrentWindow().setContentSize(390, 844)")
        }
        const raw = await evalLong(approvalScript(screen + '-redirect', true), 180_000)
        const report = JSON.parse(raw)
        expect(report.error).toBeUndefined()
        expect(report.downloadHops).toEqual([
          'authenticated',
          'signed redirect',
          'authenticated',
          'signed redirect',
          'authenticated',
          'signed redirect',
        ])
        expect(
          [...new Set(report.cards)].filter((card) => String(card).startsWith('image'))
        ).toEqual(['image-once:image-once', 'image:image-first'])
        expect(report.shots.some((path: string) => path.startsWith('no picture:'))).toBe(false)
        console.info(report.shots)
      } finally {
        if (screen === 'mobile') await restoreDesktopWindow()
      }
    },
    240_000
  )
})
