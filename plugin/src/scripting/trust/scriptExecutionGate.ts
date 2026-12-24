import type { App } from 'obsidian'
import { sha256 } from '@abele/sync-sdk/core'
import { parseScriptHeader, extractScriptBody } from '../ScriptParser'
import {
  assertScriptsNotShared,
  scriptTrustFor,
  SCRIPT_TRUST_KEY,
  ScriptTrustRecoveryRequired,
  recoverScriptProvenance,
} from './scriptTrustStorage'
import { newStateId } from '@/sync/ids'
import { storageOf } from '@/sync/vaultWrites'
import { assertNoScriptContextHold, SCRIPT_CONTEXT_HOLD_FILE } from './scriptContextHold'
import { legacyScriptPolicy } from './legacyScriptPolicy'
import { TRUST_KEY } from '../ScriptTrust'
import { rememberLocalScriptVersion } from './localScriptUpgrade'
import {
  assertCurrentScriptConnection,
  hasScriptConnection,
  scriptConnectionKey,
  scriptOutsideEverySyncScope,
  isDisconnectedPersonalScriptContext,
} from './scriptConnection'
import {
  sameBinding,
  type ManagedScript,
  type ScriptBinding,
  type ScriptProvenance,
} from './ScriptProvenance'
import type { ParsedScript } from '../types'
import { agentScriptHeld, confirmAgentScript } from './agentScriptWrites'
import { scriptsNeedReview } from './scriptReviewSwitch'

export interface ScriptApprovalRequest {
  path: string
  sha: string
  source: string
  /** The bytes approved last time on this device, when it keeps them, to show what changed. */
  previousSource?: string
  identity: ManagedScript
  recovery?: boolean
  reviewOnly?: boolean
}
export type ScriptConfirmation = (request: ScriptApprovalRequest) => Promise<boolean>
interface CheckedPermission {
  binding: ScriptBinding
  fileId: string | null
  legacyPolicy?: string
  generation: number
  provenance: ScriptProvenance
  connection: string
}
const permissions = new WeakMap<ParsedScript, CheckedPermission | null>()
/** The connection context a plain local (provenance-free) script was checked under. */
const localContexts = new WeakMap<ParsedScript, { connection: string; outside: boolean }>()
/** Scripts let through because the review was off: good only for as long as it stays off. */
const unreviewed = new WeakSet<ParsedScript>()

/** Synchronous final fence: no awaited read separates policy validation from compilation. */
export function assertScriptContext(app: App, script: ParsedScript): void {
  if (unreviewed.has(script)) {
    assertUnreviewedContext(app, script.path)
    return
  }
  assertScriptConnectionContext(app, script)
  if (agentScriptHeld(app, script.path, script.hash))
    throw new Error('This exact script version needs device-local approval')
}

function assertScriptConnectionContext(app: App, script: ParsedScript): void {
  assertNoScriptContextHold(storageOf(app))
  if (!permissions.has(script)) throw new Error('Script has no checked execution snapshot')
  const permission = permissions.get(script)
  const local = permission ? undefined : localContexts.get(script)
  if (local?.outside) {
    // Checked as lying outside every connection: no connection governs it, unless one
    // started covering its folder since the check.
    if (scriptOutsideEverySyncScope(storageOf(app), script.path)) return
    throw new Error('Script connection changed during the execution check')
  }
  if (permission) {
    permission.provenance.assertRevision(script.path, permission.generation)
    if (permission.connection !== scriptConnectionKey(storageOf(app)))
      throw new Error('Script connection changed during the execution check')
    if (
      permission.legacyPolicy !== undefined &&
      permission.legacyPolicy !== (JSON.stringify(app.loadLocalStorage(TRUST_KEY)) ?? 'null')
    )
      throw new Error('Local script approvals changed during the execution check')
  }
  const expected = permission?.binding ?? null
  const current = storageOf(app)?.loadLocalStorage(SCRIPT_TRUST_KEY) as {
    id?: string
    binding?: ScriptBinding
  } | null
  if (expected === null && !current) {
    if (!hasScriptConnection(storageOf(app))) return
    // A sync connection that was already there when the check started does not turn a
    // local script into a foreign one; only a connection that changed since then does.
    if (local && local.connection === scriptConnectionKey(storageOf(app))) return
  }
  if (
    expected &&
    current?.binding &&
    current.id === expected.localVault &&
    sameBinding(current.binding, expected)
  ) {
    assertCurrentScriptConnection(storageOf(app), expected)
    return
  }
  throw new Error('Script connection changed during the execution check')
}
/** With the review off nothing about approval is asked, only whether scripts may run here. */
function assertUnreviewedContext(app: App, path: string): void {
  if (!scriptsNeedReview()) {
    assertNoScriptContextHold(storageOf(app))
    assertScriptsNotShared(storageOf(app), path)
    return
  }
  throw new Error('This exact script version needs device-local approval')
}

/** The non-sync part of scriptTrustFor: an isolated protected context still blocks. */
async function localScriptContext(app: App): Promise<null> {
  assertNoScriptContextHold(storageOf(app))
  if (await app.vault.adapter.exists(SCRIPT_CONTEXT_HOLD_FILE))
    throw new Error('Script execution blocked while a protected context is isolated')
  return null
}
const decode = (bytes: Uint8Array) => new TextDecoder('utf-8', { fatal: true }).decode(bytes)
const equal = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((value, at) => value === b[at])

/** Every caller executes this snapshot's full bytes, never the discovery cache's body. */
export function scriptForExecution(
  app: App,
  path: string,
  confirm?: ScriptConfirmation
): Promise<ParsedScript> {
  return withReason(path, () =>
    scriptsNeedReview()
      ? checkedScriptForExecution(app, path, confirm)
      : unreviewedScriptForExecution(app, path)
  )
}

/** The script when its approval is on record, asked even while the review is off. Else throws. */
export async function approvedScript(app: App, path: string): Promise<ParsedScript> {
  const script = await withReason(path, () => checkedScriptForExecution(app, path))
  assertScriptContext(app, script)
  return script
}

async function withReason(path: string, check: () => Promise<ParsedScript>): Promise<ParsedScript> {
  try {
    return await check()
  } catch (error) {
    const original = error instanceof Error ? error : new Error(String(error ?? ''))
    const failure = original.message.trim()
      ? original
      : new Error(
          `Script execution check failed for "${path}": ${original.name || 'the platform'} supplied no failure reason`,
          { cause: error }
        )
    // WebKit's Error.stack can contain ONLY function@ frames. Preserve the reason for
    // every caller, including diagnostics that print stack instead of message.
    const header = `${failure.name}: ${failure.message}`
    if (!failure.stack?.includes(failure.message))
      failure.stack = `${header}\n${original.stack ?? ''}`
    throw failure
  }
}

/** One whole snapshot of the file as it is. Reads no approval and records none. */
async function unreviewedScriptForExecution(app: App, path: string): Promise<ParsedScript> {
  await localScriptContext(app)
  assertUnreviewedContext(app, path)
  const read = async () => new Uint8Array(await app.vault.adapter.readBinary(path))
  const bytes = await read()
  const hash = await sha256(bytes)
  const source = decode(bytes)
  const meta = parseScriptHeader(source)
  if (!meta) throw new Error('Current script has no name header')
  if (!equal(bytes, await read()))
    throw new Error('Script changed during the execution check; run it again')
  const script = { path, meta, code: extractScriptBody(source), commandId: '', hash }
  unreviewed.add(script)
  assertScriptContext(app, script)
  return script
}

async function checkedScriptForExecution(
  app: App,
  path: string,
  confirm?: ScriptConfirmation
): Promise<ParsedScript> {
  const read = async () => new Uint8Array(await app.vault.adapter.readBinary(path))
  const connection = scriptConnectionKey(storageOf(app))
  // A script outside every sync connection's folder is not consulted against sync at all.
  const outside = scriptOutsideEverySyncScope(storageOf(app), path)
  const bytes = await read()
  const fullHash = await sha256(bytes)
  if (agentScriptHeld(app, path, fullHash) && !confirm)
    throw new Error('This exact script version needs device-local approval')
  let acceptedHash: string | undefined
  const prompt = confirm
  if (prompt)
    confirm = async (request) => {
      const accepted = await prompt(request)
      if (accepted) acceptedHash = request.sha
      return accepted
    }
  let trust: Awaited<ReturnType<typeof scriptTrustFor>>
  let recovered: ManagedScript | null = null
  try {
    trust = outside ? await localScriptContext(app) : await scriptTrustFor(app)
  } catch (error) {
    if (!(error instanceof ScriptTrustRecoveryRequired) || !confirm) throw error
    const sha = await sha256(bytes)
    trust = await recoverScriptProvenance(app, async (binding) => {
      recovered = { binding, fileId: `local:${newStateId()}` }
      const accepted = await confirm({
        path,
        sha,
        source: decode(bytes),
        identity: recovered,
        recovery: true,
      })
      if (!equal(bytes, await read()))
        throw new Error('Script changed while its recovery approval was open')
      return accepted
    })
  }
  let permission: CheckedPermission | null = null
  let versionToRemember: string | null = null
  try {
    const recoveredIdentity = recovered
    if (recoveredIdentity && trust) {
      await trust.provenance.record(path, recoveredIdentity.fileId)
      await trust.provenance.approve(path, recoveredIdentity, await sha256(bytes))
    }
    if (trust) {
      const sha = await sha256(bytes)
      let initialGeneration = trust.provenance.capture(path)
      let identity = await trust.provenance.lookup(path)
      trust.provenance.assertRevision(path, initialGeneration)
      const legacy = legacyScriptPolicy(app, path, sha)
      const offlineUnmanaged =
        !identity &&
        isDisconnectedPersonalScriptContext(storageOf(app), trust.provenance.binding) &&
        !(await trust.provenance.hasSourceEvidence(path))
      const localFallback = offlineUnmanaged && legacy.verdict === 'confirmed'
      trust.provenance.assertRevision(path, initialGeneration)
      if (offlineUnmanaged && legacy.verdict === 'refused')
        throw new Error("This script was refused by this device's local source policy")
      if (offlineUnmanaged && !localFallback && !confirm)
        throw new Error('This exact local script version needs device-local approval')
      if (!identity && !localFallback && confirm && trust.provenance.binding.facet === 'personal') {
        const proposed = { binding: trust.provenance.binding, fileId: `local:${newStateId()}` }
        const accepted = await confirm({
          path,
          sha,
          source: decode(bytes),
          identity: proposed,
          recovery: true,
        })
        if (!accepted) throw new Error('This exact script version needs device-local approval')
        if (!equal(bytes, await read()))
          throw new Error('Script changed while its approval was open')
        assertNoScriptContextHold(storageOf(app))
        trust.provenance.assertRevision(path, initialGeneration)
        if (
          connection !== scriptConnectionKey(storageOf(app)) ||
          JSON.stringify(
            (
              storageOf(app)?.loadLocalStorage(SCRIPT_TRUST_KEY) as {
                binding?: ScriptBinding
              } | null
            )?.binding
          ) !== JSON.stringify(proposed.binding)
        )
          throw new Error('Script connection changed while its approval was open')
        await trust.provenance.record(path, proposed.fileId)
        await trust.provenance.approve(path, proposed, sha)
        initialGeneration = trust.provenance.capture(path)
        identity = await trust.provenance.lookup(path)
      }
      if (!localFallback && !identity?.fileId)
        throw new Error(
          'Script provenance is unknown; execution blocked. Review this script under Settings → Scripts → Library; pending sync writes must settle first'
        )
      if (trust.provenance.binding.facet === 'scoped')
        throw new Error('Shared and agent connections refuse script execution')
      // Only an explicit receipt can be promoted; automatic optional-policy baselines
      // (including unmarked older records) do not prove reviewed or locally authored bytes.
      if (!localFallback && legacy.exact) {
        await trust.provenance.approve(path, identity, sha)
      }
      const alreadyApproved = localFallback || (await trust.provenance.approved(identity, sha))
      trust.provenance.assertRevision(path, initialGeneration)
      if (!alreadyApproved) {
        if (!confirm) throw new Error('This exact script version needs device-local approval')
        trust.store.close()
        const accepted = await confirm({ path, sha, source: decode(bytes), identity: identity })
        if (!accepted) throw new Error('This exact script version needs device-local approval')
        if (!equal(bytes, await read()))
          throw new Error('Script changed while its approval was open')
        if (connection !== scriptConnectionKey(storageOf(app)))
          throw new Error('Script connection changed while its approval was open')
        trust = await scriptTrustFor(app)
        if (!trust) throw new Error('Script provenance changed while its approval was open')
        trust.provenance.assertRevision(path, initialGeneration)
        const current = await trust.provenance.lookup(path)
        trust.provenance.assertRevision(path, initialGeneration)
        if (
          !current ||
          current.fileId !== identity.fileId ||
          !sameBinding(current.binding, identity.binding)
        ) {
          throw new Error('Script identity or policy changed while its approval was open')
        }
        await trust.provenance.approve(path, identity, sha)
      }
      if (!equal(bytes, await read())) {
        throw new Error('Script changed during the execution check; run it again')
      }
      // Revalidate identity AFTER the native read as well as before it.
      // Refresh the descriptor after awaited checks: a connection/facet switch cannot inherit
      // the earlier personal decision, even if the on-disk bytes happen to be identical.
      const live = await scriptTrustFor(app)
      try {
        if (!live || !sameBinding(live.provenance.binding, trust.provenance.binding)) {
          throw new Error('Script connection changed during the execution check')
        }
        // Keep the original observation across every await; a completed mutation is not a
        // new permission baseline merely because it restored the same identity/approval.
        const generation = initialGeneration
        live.provenance.assertRevision(path, generation)
        const current = await live.provenance.lookup(path)
        if (localFallback) {
          if (
            current ||
            (await live.provenance.hasSourceEvidence(path)) ||
            legacy.key !== legacyScriptPolicy(app, path, sha).key
          )
            throw new Error(
              'Script provenance or local approval changed during the execution check'
            )
        } else if (
          !current ||
          current.fileId !== identity.fileId ||
          !(await live.provenance.approved(current, sha))
        ) {
          throw new Error('Script provenance changed during the execution check')
        }
        live.provenance.assertRevision(path, generation)
        // A verified approval in the temporary local recovery namespace is an explicit
        // local decision, not an old remote binding's permission. Carry only its exact bytes.
        if (localFallback || live.provenance.binding.endpoint === 'local:') versionToRemember = sha
        permission = {
          binding: { ...live.provenance.binding },
          fileId: current?.fileId ?? null,
          ...(localFallback ? { legacyPolicy: legacy.key } : {}),
          generation,
          provenance: live.provenance,
          connection,
        }
      } finally {
        live?.store.close()
      }
    }
    if (!trust && !equal(bytes, await read()))
      throw new Error('Script changed during the execution check; run it again')
    const source = decode(bytes)
    const meta = parseScriptHeader(source)
    if (!meta) throw new Error('Current script has no name header')
    const script = { path, meta, code: extractScriptBody(source), commandId: '', hash: fullHash }
    permissions.set(script, permission)
    if (!permission) localContexts.set(script, { connection, outside })
    assertScriptConnectionContext(app, script)
    if (agentScriptHeld(app, path, fullHash)) {
      if (acceptedHash !== fullHash) {
        if (
          !confirm ||
          !(await confirm({
            path,
            sha: fullHash,
            source,
            identity: permission
              ? { binding: permission.binding, fileId: permission.fileId }
              : {
                  binding: {
                    localVault: 'local',
                    endpoint: 'local:',
                    vaultId: 'local',
                    principal: 'local',
                    facet: 'personal',
                    grantId: null,
                  },
                  fileId: null,
                },
          }))
        )
          throw new Error('This exact script version needs device-local approval')
      }
      if (!equal(bytes, await read())) throw new Error('Script changed while its approval was open')
      assertScriptConnectionContext(app, script)
      confirmAgentScript(app, fullHash)
    }
    assertScriptContext(app, script)
    if (
      (versionToRemember !== null || (!trust && acceptedHash === fullHash)) &&
      (acceptedHash === fullHash ||
        !!permission?.fileId ||
        legacyScriptPolicy(app, path, fullHash).exact)
    ) {
      // Persist only AFTER the final synchronous context fence, never from an invalidated
      // approval or a scoped transition during the awaited IDB checks.
      rememberLocalScriptVersion(app, path, versionToRemember ?? fullHash)
      assertScriptContext(app, script)
    }
    return script
  } finally {
    trust?.store.close()
  }
}
