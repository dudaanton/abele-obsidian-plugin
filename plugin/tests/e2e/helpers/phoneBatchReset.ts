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
      apiMatch:!!window.__abeleTest && window.__e2eInstalledBuild?.apiRef?.deref()===window.__abeleTest,
      installedGeneration:window.__e2eInstalledBuild?.generation ?? null,
      pageGeneration:window.__e2ePageGeneration}))()`,
    30_000
  )
  if (identityRaw.startsWith('Error:')) throw new Error(identityRaw)
  const identity = JSON.parse(identityRaw) as {
    vault?: unknown
    appId?: unknown
    apiMatch?: boolean
    installedGeneration?: unknown
    pageGeneration?: unknown
  }
  const value = (actual: unknown) => JSON.stringify(actual) ?? 'undefined'
  const failures: string[] = []
  if (identity.vault !== vault)
    failures.push(`vault: expected ${value(vault)}, actual ${value(identity.vault)}`)
  if (!validPoolAppId(identity.appId, true))
    failures.push(
      `appId: expected 1-128 characters matching [A-Za-z0-9_-]+ or documents/[A-Za-z0-9_-]+, actual ${value(identity.appId)}`
    )
  if (identity.apiMatch !== true)
    failures.push(`build API: expected true, actual ${value(identity.apiMatch)}`)
  if (
    typeof identity.pageGeneration !== 'number' ||
    identity.installedGeneration !== identity.pageGeneration
  )
    failures.push(
      `build generation: expected ${value(identity.pageGeneration)}, actual ${value(identity.installedGeneration)}`
    )
  if (failures.length)
    throw new Error(`Phone batch reset refused the loaded identity: ${failures.join('; ')}`)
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
