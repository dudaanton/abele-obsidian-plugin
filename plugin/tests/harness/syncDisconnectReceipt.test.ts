import { modalDismiss } from '../e2e/helpers/modalDismiss'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('reports a refused disconnect and restores the live service', async () => {
  const source = readFileSync('tests/e2e/helpers/syncDriver.ts', 'utf8')
  const emitted =
    /async disconnect\(id: string\)[\s\S]*?this\.long\(\s*'disconnect connection',\s*`([\s\S]*?)`\s*\)/.exec(
      source
    )?.[1]
  expect(emitted).toBeDefined()
  const script = emitted!
    .replaceAll('${modalDismiss}', modalDismiss.toString())
    .replaceAll('${JSON.stringify(id)}', '"sample-connection"')

  const original = async () => {
    throw Object.assign(new Error('unresolved projection evidence'), {
      name: 'ExternalRecoveryRequired',
      recoverySubstep: 'inspection',
    })
  }
  const svc = { disconnect: original, rows: { value: [{ id: 'sample-connection' }] } }
  const root = { querySelectorAll: () => [] }
  const evaluate = new Function(
    'svc',
    'document',
    'settingsDoc',
    'openSyncTab',
    'icon',
    'connectionRow',
    'poll',
    'modal',
    'press',
    'closeSettings',
    `return (async()=>{${script}})()`
  )
  await expect(
    evaluate(
      svc,
      root,
      () => root,
      async () => root,
      () => {},
      () => root,
      async (predicate: () => boolean) => predicate(),
      () => root,
      async () => {
        await svc.disconnect('sample-connection').catch(() => {})
      },
      async () => {}
    )
  ).rejects.toThrow(
    'Disconnect refused: {"name":"ExternalRecoveryRequired","message":"unresolved projection evidence","substep":"inspection"}'
  )
  expect(svc.disconnect).toBe(original)
})
