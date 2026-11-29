import { validPoolAppId } from '../../../src/testing/phonePoolWipe'

/** The leased, verified test page supplies the loaded pool identity for its guarded reset. */
export async function resetPhoneBatchSyncState(
  vault: string,
  lease: string | undefined,
  run: (code: string, timeoutMs: number) => Promise<string>
): Promise<void> {
  if (!vault) throw new Error('Phone batch reset requires the leased vault')
  if (!lease) throw new Error('Phone batch reset requires the phone lease')
  const identityRaw = await run(
    `(() => JSON.stringify({vault:app.vault.getName(),appId:app.appId,
      testBuild:window.__e2eInstalledBuild?.api===window.__abeleTest &&
        window.__e2eInstalledBuild?.generation===performance.timeOrigin}))()`,
    30_000
  )
  if (identityRaw.startsWith('Error:')) throw new Error(identityRaw)
  const identity = JSON.parse(identityRaw) as {
    vault?: unknown
    appId?: unknown
    testBuild?: boolean
  }
  if (
    identity.vault !== vault ||
    !validPoolAppId(identity.appId, true) ||
    identity.testBuild !== true
  )
    throw new Error('Phone batch reset refused the loaded vault identity or test build')
  const appId = identity.appId
  const request = { vault, appId, confirm: 'wipe-sync-phone-pool' }
  const raw = await run(
    `(async()=>JSON.stringify(await window.__abeleTest.wipePhonePool(${JSON.stringify(request)})))()`,
    180_000
  )
  if (raw.startsWith('Error:')) throw new Error(raw)
  const result = JSON.parse(raw) as { paths?: string[] }
  if (JSON.stringify(result.paths) !== JSON.stringify(['.abele-sync']))
    throw new Error('Phone batch reset did not clear its private root')
}
