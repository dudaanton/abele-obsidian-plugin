import { afterEach, expect, it, vi } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const transport = vi.hoisted(() => ({
  eval: vi.fn(),
  shot: vi.fn(),
  expose: vi.fn(() => vi.fn()),
  serve: vi.fn(),
}))
vi.mock('node:http', () => {
  const methods = {
    createServer: (handler: (...args: unknown[]) => void) => {
      transport.serve.mockImplementation(handler)
      return {
        once: vi.fn(),
        listen: (_port: number, _host: string, ready: () => void) => ready(),
        address: () => ({ port: 12345 }),
        closeAllConnections: vi.fn(),
        close: (done: () => void) => done(),
      }
    },
  }
  return { ...methods, default: methods }
})
vi.mock('../e2e/helpers/obsidianCli', () => ({ evalLong: transport.eval }))
vi.mock('../e2e/helpers/target', () => ({ onPhone: () => true }))
vi.mock('../e2e/helpers/phone', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../e2e/helpers/phone')>()),
  screenshot: transport.shot,
  exposeToPhone: transport.expose,
}))
import { measureDesign } from '../e2e/helpers/designLint'

let directory: string
// The transport is entirely mocked: this harness test never takes or drives a device.
afterEach(() => {
  if (directory) rmSync(directory, { recursive: true, force: true })
  vi.clearAllMocks()
})
it('captures and annotates native phone evidence without Electron, Node or filesystem APIs in the page', async () => {
  directory = mkdtempSync(join(tmpdir(), 'sample-design-transport-'))
  const image = Buffer.alloc(512 * 1024, 42)
  transport.shot.mockImplementation((path) => writeFileSync(path, image))
  transport.eval
    .mockResolvedValueOnce(
      JSON.stringify({
        selector: '.sample',
        viewport: { width: 390, height: 844 },
        mobile: true,
        scale: [0, 4, 8],
        elements: [],
      })
    )
    .mockImplementationOnce(async (code: string) => {
      const readPrefix = code.slice(code.indexOf('{') + 1, code.indexOf('const {snapshot'))
      const requestUrl = vi
        .fn()
        .mockRejectedValueOnce(Error('Connection unavailable before reverse socket opens'))
        .mockResolvedValueOnce({ json: { png: 'sample' } })
      const response = await new Function(
        'requestUrl',
        `return (async()=>{${readPrefix};return response})()`
      )(requestUrl)
      expect(response.json.png).toBe('sample')
      expect(requestUrl).toHaveBeenCalledTimes(2)
      const url = JSON.parse(/url:("[^"]+")/.exec(code)![1]) as string
      // Exercise the real payload route directly. A loopback socket's scheduling
      // is unrelated to the native-phone transport contract under test.
      const payload = await new Promise<string>((resolve) => {
        transport.serve(
          { method: 'GET', url: new URL(url).pathname },
          {
            writeHead(status: number) {
              expect(status).toBe(200)
              return this
            },
            end: resolve,
          }
        )
      })
      const decoded = JSON.parse(payload)
      expect(decoded).toMatchObject({
        snapshot: { selector: '.sample' },
        violations: [],
      })
      expect(decoded.png).toBe('data:image/png;base64,' + image.toString('base64'))
      return JSON.stringify([
        { name: 'annotated.png', data: 'data:image/png;base64,' + image.toString('base64') },
      ])
    })
  const report = await measureDesign('.sample', directory)
  expect(report.violations).toEqual([])
  expect(transport.shot).toHaveBeenCalledWith(join(directory, 'capture.png'))
  for (const [code] of transport.eval.mock.calls)
    expect(code).not.toMatch(/require\(['"](?:fs|path|@electron\/remote)/)
  expect(transport.eval.mock.calls[1][0]).not.toContain(image.toString('base64'))
  expect(transport.eval.mock.calls[1][0].length).toBeLessThan(12_000)
  expect(transport.expose).toHaveBeenCalledOnce()
  expect(transport.expose.mock.results[0].value).toHaveBeenCalledOnce()
  // Compare every byte natively instead of walking half a million indexed properties.
  expect(Buffer.compare(readFileSync(join(directory, 'annotated.png')), image)).toBe(0)
})
