// @vitest-environment node
import { spawnSync } from 'node:child_process'
import { get, type IncomingHttpHeaders } from 'node:http'
import { expect, it } from 'vitest'
import { startCanvasWebServer } from '../e2e/canvasWebServer'

const page = (url: string) =>
  new Promise<{ status: number | undefined; headers: IncomingHttpHeaders; text: string }>(
    (resolve, reject) => {
      get(url, (response) => {
        let text = ''
        response.setEncoding('utf8')
        response.on('data', (chunk) => {
          text += chunk
        })
        response.on('end', () =>
          resolve({ status: response.statusCode, headers: response.headers, text })
        )
        response.on('error', reject)
      }).on('error', reject)
    }
  )

it('serves canvas pages while the test thread waits synchronously for the renderer', async () => {
  const server = await startCanvasWebServer()
  try {
    // A renderer RPC blocks this thread too: serving the page must be independent of it.
    const request = spawnSync(
      process.execPath,
      [
        '-e',
        `fetch(${JSON.stringify(server.origin + '/framable')}).then(async r => process.stdout.write(await r.text()))`,
      ],
      { timeout: 5000, encoding: 'utf8' }
    )
    expect(request.error).toBeUndefined()
    expect(request.status).toBe(0)
    expect(request.stdout).toContain('<title>Sample framable page</title>')
    const refused = await page(server.origin + '/refused')
    expect(refused.headers['x-frame-options']).toBe('DENY')
    expect(refused.headers['content-security-policy']).toBe("frame-ancestors 'none'")
    expect(refused.text).toContain('<title>Sample refused page</title>')
    expect((await page(server.origin + '/missing')).status).toBe(404)
  } finally {
    await server.close()
  }
})

it('rebinds the worker fixture to a new endpoint and closes the old listener', async () => {
  const server = await startCanvasWebServer()
  try {
    const oldOrigin = server.origin
    const port = await server.rebind()
    expect(server.origin).toBe(`http://127.0.0.1:${port}`)
    expect(server.origin).not.toBe(oldOrigin)
    await expect(page(oldOrigin + '/framable')).rejects.toThrow()
    expect((await page(server.origin + '/framable')).text).toContain('Sample framable page')
  } finally {
    await server.close()
  }
})
