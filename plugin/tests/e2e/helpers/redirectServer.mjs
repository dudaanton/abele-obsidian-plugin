// Two origins with controlled redirects. Only invented credentials, never logged.
import { createServer } from 'node:http'
import { installFixtureHttpTrace } from './syncFixtureHttpTrace.mjs'
// These phone probes traverse the same USB reverse as token fixtures.
installFixtureHttpTrace(() => {}, process.env.E2E_TARGET === 'phone')
const seen = []
const sink = createServer((req, res) => {
  seen.push({
    destination: 'other-origin',
    path: req.url,
    authenticated: !!req.headers.authorization,
  })
  res.end(JSON.stringify({ ok: true }))
})
sink.listen(0, '127.0.0.1', () => {
  const server = createServer((req, res) => {
    if (req.url === '/seen') {
      res.end(JSON.stringify(seen))
      return
    }
    seen.push({
      destination: 'original',
      path: req.url,
      authenticated: !!req.headers.authorization,
    })
    if (req.url === '/api/graphql') {
      let body = ''
      req.on('data', (chunk) => {
        body += chunk.toString()
      })
      req.on('end', () => {
        let parsed
        try {
          parsed = JSON.parse(body)
        } catch {
          parsed = null
        }
        const valid = parsed && typeof parsed === 'object' && typeof parsed.query === 'string'
        res.writeHead(valid ? 200 : 400, { 'Content-Type': 'application/json' })
        res.end(
          JSON.stringify(
            valid
              ? { data: { echo: parsed.query, variables: parsed.variables } }
              : { message: 'Expected a JSON object' }
          )
        )
      })
    } else if (req.url === '/same-origin' || req.url === '/api/v3/same-origin') {
      res.writeHead(302, { Location: '/landed' })
      res.end()
    } else if (req.url === '/other-origin' || req.url === '/api/v3/other-origin') {
      res.writeHead(302, { Location: `http://127.0.0.1:${sink.address().port}/landed` })
      res.end()
    } else if (req.url === '/other-host' || req.url === '/api/v3/other-host') {
      res.writeHead(302, { Location: `http://localhost:${sink.address().port}/landed` })
      res.end()
    } else {
      res.end(JSON.stringify({ ok: true }))
    }
  })
  server.listen(0, '127.0.0.1', () => {
    console.log(`listening ${server.address().port} ${sink.address().port}`)
    const excluded = new Set([server.address().port, sink.address().port])
    process.on('message', async ({ rebind }) => {
      const listener = [server, sink].find((one) => one.address()?.port === rebind)
      if (!listener) return
      for (let attempt = 0; attempt < 10; attempt++) {
        listener.closeAllConnections()
        await new Promise((resolve) => listener.close(resolve))
        await new Promise((resolve) => listener.listen(0, '127.0.0.1', resolve))
        const port = listener.address().port
        if (excluded.has(port)) continue
        excluded.add(port)
        process.send({ previous: rebind, rebound: port })
        return
      }
      throw new Error('Redirect fixture could not bind a new port')
    })
  })
})
