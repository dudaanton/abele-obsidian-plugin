// @vitest-environment node
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, it, vi } from 'vitest'

it('admits the restored folder connection before listing sessions', async () => {
  const source = readFileSync(resolve(__dirname, '../e2e/debugJourney.e2e.test.ts'), 'utf8')
  const setup = source
    .slice(source.indexOf('const registration=${JSON.stringify(registration)},connection='))
    .split('      app.workspace.rightSplit.collapse();')[0]
    .replace('${JSON.stringify(registration)}', '"sample-registration"')
  let admitted = false
  const connection = {
    connect: async () => {
      await Promise.resolve()
      admitted = true
    },
    client: {
      listSessions: async () => {
        if (!admitted) throw Error('disconnected')
        return []
      },
    },
  }
  await new Function('nodes', 'chats', `return (async()=>{${setup}})()`)(
    { connection: () => connection },
    { tabOrder: { value: [] } }
  )
  expect(admitted).toBe(true)
})

it('waits for the template review action to mount before using it', async () => {
  const source = readFileSync(resolve(__dirname, '../e2e/templateTrust.e2e.test.ts'), 'utf8')
  const script = source.match(/const notice = [^\n]+\n([\s\S]*?) {6}const press/)[1]
  const click = vi.fn()
  let probes = 0
  const notice = () => (++probes < 3 ? undefined : { querySelector: () => ({ click }) })
  const until = async (probe: () => unknown) => {
    for (let i = 0; i < 10; i++) {
      const result = probe()
      if (result) return result
      await Promise.resolve()
    }
    throw Error('review action never mounted')
  }
  await new Function(
    'notice',
    'until',
    `return (async()=>{${script};(await reviewAction()).click()})()`
  )(notice, until)
  expect(click).toHaveBeenCalledOnce()
})
