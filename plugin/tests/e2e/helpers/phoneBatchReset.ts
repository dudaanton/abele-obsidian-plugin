/** The batch lease and independent app identity authorize a full test-pool reset. */
export async function resetPhoneBatchSyncState(
  vault: string,
  appId: string | undefined,
  lease: string | undefined,
  run: (code: string, timeoutMs: number) => Promise<string>
): Promise<void> {
  if (!vault || !appId) throw new Error('Phone batch reset requires the leased vault and appId')
  if (!lease) throw new Error('Phone batch reset requires the phone lease')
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
