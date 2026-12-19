import type { Server } from 'node:http'
import type { ChildProcess } from 'node:child_process'

export async function stopFixtureProcess(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => child.kill('SIGKILL'), 5000)
    child.once('exit', () => {
      clearTimeout(timer)
      resolve()
    })
    child.kill()
  })
}

/** Close stale connections before listening again; never reuse an attempted port. */
export async function rebindFixtureListener(
  server: Server,
  excluded: Set<number>
): Promise<number> {
  for (let attempt = 0; attempt < 10; attempt++) {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
    await new Promise<void>((resolve, reject) => {
      const failed = (error: Error) => reject(error)
      server.once('error', failed)
      server.listen(0, '127.0.0.1', () => {
        server.off('error', failed)
        resolve()
      })
    })
    const address = server.address()
    if (address && typeof address === 'object' && !excluded.has(address.port)) {
      excluded.add(address.port)
      return address.port
    }
  }
  throw new Error('Fixture could not bind a new port')
}

/** The child acknowledges only after its replacement listener has opened. */
export function rebindFixtureProcess(child: ChildProcess, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const finish = (error?: Error, next?: number) => {
      clearTimeout(timer)
      child.off('message', message)
      child.off('exit', exited)
      if (error) reject(error)
      else resolve(next!)
    }
    const message = (value: { rebound?: number; previous?: number }) => {
      if (value.previous === port && value.rebound) finish(undefined, value.rebound)
    }
    const exited = () => finish(new Error('Fixture exited while rebinding'))
    const timer = setTimeout(() => finish(new Error('Fixture rebind timed out')), 10000)
    child.on('message', message)
    child.once('exit', exited)
    child.send({ rebind: port }, (error) => {
      if (error) finish(new Error('Fixture rebind request failed'))
    })
  })
}

export function installFixtureRebind(server: Server): void {
  const address = server.address()
  const excluded = new Set<number>(address && typeof address === 'object' ? [address.port] : [])
  process.on('message', async (value: { rebind?: number }) => {
    if (!value.rebind) return
    const current = server.address()
    if (!current || typeof current !== 'object' || current.port !== value.rebind) return
    const rebound = await rebindFixtureListener(server, excluded)
    process.send?.({ previous: value.rebind, rebound })
  })
}
