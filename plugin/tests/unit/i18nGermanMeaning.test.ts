import { catalogs } from '@/i18n/catalogs'
import { initializeLocale, t } from '@/i18n'
import { settingsCount } from '@/i18n/settingsCounts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const german = catalogs.de as Record<string, string>

beforeAll(() => initializeLocale('de', catalogs.de))
afterAll(() => initializeLocale('en', catalogs.en))

/** Every German text that breaks a rule, with its key, so a failure names the string to fix. */
const offenders = (rule: RegExp) =>
  Object.entries(german)
    .filter(([, text]) => rule.test(text))
    .map(([key, text]) => `${key}: ${text}`)

describe('German texts before something is lost, sent or allowed', () => {
  it('says that discarding loses the changes and keeps what is staged', () => {
    const text = german['streamB.whatChangedInSinceTheLastCommit.235fe2']
    expect(text).toContain('gehen verloren')
    expect(text).toContain('vorgemerkte')
    expect(text).toContain('bleiben')
  })

  it('says that a forced push replaces the remote branch and what it still holds', () => {
    expect(german['streamB.replaceTheBranchOnTheRemote.a153c5']).toContain('ersetzen')
    expect(german['streamB.wasRebasedAfterItWasPushedSo.8f5682']).toContain('enthält noch')
  })

  it('tells going back in the chat apart from putting files back', () => {
    expect(german['streamB.goBackInChat.1cec2a']).toBe('Im Chat zurückgehen')
    expect(german['streamB.putFilesBack.2a77d8']).toBe('Dateien wiederherstellen')
    expect(german['streamB.putFilesBackAndGoBack.d25972']).toMatch(/wiederherstellen.*zurückgehen/)
    expect(german['streamB.theAgentMadeItItGoesTo.03907a']).toContain('Papierkorb')
  })

  it('says that undo brings back the card and not the trashed note', () => {
    const text = german['streamC.82439c5b456bc52d']
    expect(text).toContain('Papierkorb')
    expect(text).toContain('nur die Karte')
  })

  it('says that the synced keys cannot be read without the passphrase', () => {
    expect(german['settings.SecretStoreSettings.every_api_key_and_token.5e8bd0ab']).toContain(
      'unlesbar'
    )
  })

  it('says that turning synced keys off removes the store from the settings', () => {
    for (const key of [
      'settings.SecretStoreSettings.the_store_leaves_the_settings.b87b1814',
      'settings.SecretStoreSettings.the_store_is_removed_from.7d71216a',
    ])
      expect(german[key]).toContain('aus den Einstellungen entfernt')
  })

  it('offers the list of deleted files, never the deletion of files', () => {
    const text = german['settings.SyncSettings.pause_share_deleted_files_disconnect.20903c85']
    expect(text).toContain('gelöschte Dateien')
    expect(text).not.toMatch(/Dateien löschen/)
  })

  it('names sharing, not a stock', () => {
    expect(german['settings.SyncSettings.share.51fc2d24']).toBe('Teilen…')
  })
})

describe('German wording across the whole catalog', () => {
  it('uses one word for each term of the product', () => {
    expect(
      offenders(
        /Tresor|Gewölbe|Leinw[aä]nd|Registerkarte|Fertigkeit|Abfangjäger|Fernbedienung|inszeniert|Speisekarte|Drehbuch|Pull-Anfrage/
      )
    ).toEqual([])
  })

  it('addresses the reader formally', () => {
    expect(offenders(/(?<!\p{L})(du|dich|dir|dein(e[mnrs]?)?)(?!\p{L})/iu)).toEqual([])
  })

  it('quotes the German way', () => {
    expect(offenders(/[«»\u200B]/)).toEqual([])
  })
})

describe('German counts', () => {
  it.each([0, 1, 2, 5, 11, 21])('counts %i files', (count) => {
    expect(settingsCount('file', count)).toBe(count === 1 ? '1 Datei' : `${count} Dateien`)
  })

  it('counts a part of a total', () => {
    expect(
      t('settings.TransferSettings.value_of_value.ca6c5e5f', { value0: '3', value1: '5' })
    ).toBe('3 von 5')
  })

  it.each([1, 5, 21])('tells the %i minutes a sync still needs', (minutes) => {
    expect(t('settings.sync.presentation.c42b56810e72964d', { minutes })).toBe(
      ` · noch etwa ${minutes} Min.`
    )
  })
})
