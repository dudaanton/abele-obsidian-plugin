import { createServer } from 'node:http'
import { samplePng } from '../fixtures/docx/samplePng'

// Keep only the current fixture for byte comparison.
let last: { size: number; bytes: Buffer } | undefined
export function picture(size: number): Buffer {
  if (last?.size !== size) last = { size, bytes: Buffer.from(samplePng(1024, size * 256, 0)) }
  return last.bytes
}

export async function imageServer() {
  const server = createServer((req, res) => {
    req.resume()
    const [api, size] = (req.url ?? '').slice(1).split('/')
    if (!['1.5', '5', '15'].includes(size)) return res.writeHead(404).end()
    if (api === 'download') {
      res.setHeader('Content-Type', 'image/png')
      return res.end(picture(Number(size)))
    }
    const base64 = picture(Number(size)).toString('base64')
    const images = [{ image_url: { url: 'data:image/png;base64,' + base64 } }]
    res.setHeader('Content-Type', 'application/json')
    res.end(
      JSON.stringify(
        api === 'openai' ? { data: [{ b64_json: base64 }] } : { choices: [{ message: { images } }] }
      )
    )
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('Missing fixture port')
  return {
    origin: 'http://127.0.0.1:' + address.port,
    close: () => server.close(),
  }
}
