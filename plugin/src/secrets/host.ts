/**
 * The synced secret store, wired to the running plugin: `data.json` for the store, Obsidian's
 * keychain for this device's key.
 *
 * Why `data.json` and not a file of its own beside it: Obsidian Sync carries exactly four
 * files out of a plugin's folder — `manifest.json`, `main.js`, `styles.css` and `data.json` —
 * and ignores anything else there, so a separate file would never reach a phone synced that
 * way. The cost is that every settings save rewrites the store's few kilobytes of ciphertext
 * unchanged, which is harmless: the store is only re-encrypted when a secret changes.
 */
import type { Plugin } from 'obsidian'
import { watch } from 'vue'
import { AbeleConfig } from '@/services/AbeleConfig'
import { collectEntries, isDeviceOnly } from '@/transfer/entries'
import { voiceKeyId, voiceSettings } from '@/ai/transcriptionSettings'
import { readConnection } from '@/sync/connection'
import type { LocalStorage } from '@/sync/ledgerId'
import { SecretStore, isDeviceSecretId, type StoreHost } from './SecretStore'
import type { SecretStoreFile, StoreOff } from './storeFile'
import { syncSecretKeychain } from './syncMetadata'

/**
 * Every keychain id the settings point at. The transfer sections already say, for each thing
 * that can travel, which keychain ids it needs — the one list of what is a secret, so a new
 * setting that declares its `secretsOf` is in the store the day it exists.
 *
 * Except a `deviceOnly` section's: the sync device token belongs to the device that enrolled,
 * and the store would carry it to every other one (`SecretStore.device`).
 */
export function pluginSecretIds(): string[] {
  const ids = collectEntries(AbeleConfig.getInstance().exportSettings())
    .filter((entry) => !isDeviceOnly(entry.section))
    .flatMap((entry) => entry.secretIds ?? [])
  // Voice input reads its key under a default name even when its settings were never
  // touched, and untouched settings are no entry at all.
  ids.push(voiceKeyId())
  const speechKeyId = voiceSettings().speechApiKeyId
  if (speechKeyId) ids.push(speechKeyId)
  return [...new Set(ids)]
}

/**
 * What the store must never hold (`StoreHost.deviceOnly`): the sync device token this vault's
 * connection names, read from local storage where the connection lives, and the ids of every
 * `deviceOnly` section. Only a device secret's name counts — an id pointed elsewhere would
 * otherwise have the store drop somebody's provider key.
 */
export function deviceOnlySecretIds(storage?: LocalStorage): string[] {
  const ids = collectEntries(AbeleConfig.getInstance().exportSettings())
    .filter((entry) => isDeviceOnly(entry.section))
    .flatMap((entry) => entry.secretIds ?? [])
  if (storage !== undefined) {
    const connection = readConnection(storage)
    ids.push(connection.deviceTokenId)
    // Kept to tell a server a device left (`sync/revoke.ts`): this device's alone, like the other.
    ids.push(...connection.pendingRevoke.map((entry) => entry.tokenId))
  }
  return [...new Set(ids.filter(isDeviceSecretId))]
}

/** Syncthing's name for the loser of a conflict: `data.sync-conflict-<date>-<time>-<device>.json`. */
export const CONFLICT_COPY = /(^|\/)data\.sync-conflict-[^/]*\.json$/

export function pluginStoreHost(plugin: Plugin): StoreHost {
  const adapter = plugin.app.vault.adapter
  const dir = plugin.manifest.dir ?? `${plugin.app.vault.configDir}/plugins/abele`
  const keychain = syncSecretKeychain(plugin.app)

  return {
    keychain: () => keychain,
    read: () => AbeleConfig.getInstance().secretStore,
    write: async (file: SecretStoreFile | StoreOff | null) => {
      const config = AbeleConfig.getInstance()
      config.secretStore = file ?? undefined
      await config.saveSettings()
    },
    ids: pluginSecretIds,
    deviceOnly: () => deviceOnlySecretIds(plugin.app),
    localOnly: (id) => {
      const config = AbeleConfig.getInstance()
      const chosen = config.sectionSettings?.chosen
      if (!chosen) return false
      const uses = collectEntries(config.exportSettings()).filter((entry) =>
        entry.secretIds?.includes(id)
      )
      // A draft is not permission to share: its section is known only once settings name it.
      return uses.length === 0 || uses.every((entry) => !chosen.has(entry.section))
    },
    conflictCopies: async () => {
      const listed = await adapter.list(dir)
      const copies: unknown[] = []
      for (const path of listed.files.filter((file) => CONFLICT_COPY.test(file))) {
        try {
          const parsed = JSON.parse(await adapter.read(path)) as { secretStore?: unknown }
          if (parsed?.secretStore) copies.push(parsed.secretStore)
        } catch {
          // Not JSON, or gone between the listing and the read: nothing to merge from it.
        }
      }
      return copies
    },
    now: () => Date.now(),
  }
}

export function createPluginSecrets(plugin: Plugin): SecretStore {
  const store = new SecretStore(pluginStoreHost(plugin))
  if (AbeleConfig.getInstance().sectionSettings)
    plugin.register(
      watch(
        () => AbeleConfig.getInstance().version.value,
        () => store.syncReferenced()
      )
    )
  return store
}
