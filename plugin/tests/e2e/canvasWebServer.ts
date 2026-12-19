import { Worker } from 'node:worker_threads'
import { rebindFixtureListener } from './helpers/fixtureRebind'

/** The fixture must answer even while the test waits synchronously for the renderer. */
export async function startCanvasWebServer() {
  // Renderer calls are synchronous in the test process. A server on its event loop cannot
  // answer the page and title requests those calls are waiting for.
  const worker = new Worker(
    `
    const { parentPort } = require('node:worker_threads')
    const { createServer } = require('node:http')
    const page = title => '<!doctype html><html><head><title>'+title+'</title></head><body style="margin:0;font:16px sans-serif;background:#e8f0ff"><h1>'+title+'</h1><button id="sample-action">Sample action</button></body></html>'
    const server = createServer((req, res) => {
      if (req.url?.startsWith('/framable')) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
        res.end(page('Sample framable page'))
      } else if (req.url?.startsWith('/refused')) {
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'X-Frame-Options': 'DENY',
          'Content-Security-Policy': "frame-ancestors 'none'",
        })
        res.end(page('Sample refused page'))
      } else {
        res.writeHead(404)
        res.end()
      }
    })
    const excluded = new Set()
    const rebind = ${rebindFixtureListener.toString()}
    parentPort.on('message', async () => parentPort.postMessage(await rebind(server, excluded)))
    server.listen(0, '127.0.0.1', () => {
      excluded.add(server.address().port)
      parentPort.postMessage(server.address().port)
    })
  `,
    { eval: true }
  )
  try {
    const listening = () =>
      new Promise<number>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error('Canvas web fixture did not listen')),
          10_000
        )
        const finish = () => {
          clearTimeout(timer)
          worker.off('error', failed)
          worker.off('exit', exited)
        }
        const failed = (error: Error) => {
          finish()
          reject(error)
        }
        const exited = (code: number) =>
          failed(new Error(`Canvas web fixture exited before listening: ${code}`))
        worker.once('error', failed)
        worker.once('exit', exited)
        worker.once('message', (port: number) => {
          finish()
          resolve(port)
        })
      })
    let port = await listening()
    return {
      get origin() {
        return `http://127.0.0.1:${port}`
      },
      rebind: async () => {
        const next = listening()
        worker.postMessage('rebind')
        port = await next
        return port
      },
      close: async () => {
        await worker.terminate()
      },
    }
  } catch (error) {
    await worker.terminate()
    throw error
  }
}
