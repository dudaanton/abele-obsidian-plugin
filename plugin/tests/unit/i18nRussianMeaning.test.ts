import { describe, expect, it } from 'vitest'
import { catalogs } from '../../src/i18n/catalogs'
import type { MessageKey } from '../../src/i18n/types'

/**
 * Russian strings that once said something else than the control does. The wording may change;
 * the meaning pinned here may not, because a wrong word on these controls costs work or access.
 */
const russian = catalogs.ru
const text = (key: MessageKey): string => {
  const value = russian[key]
  return typeof value === 'string' ? value : Object.values(value ?? {}).join('\n')
}

const MEANS: [what: string, key: MessageKey, says: RegExp, never?: RegExp][] = [
  [
    'discarding changes warns that they are lost',
    'streamB.whatChangedInSinceTheLastCommit.235fe2',
    /будут потеряны|пропад/,
  ],
  [
    'pushing a rebased branch says it replaces the copy',
    'streamB.wasRebasedAfterItWasPushedSo.8f5682',
    /Отправка заменит/,
    /нажат|удал[её]нн\S+ копи/i,
  ],
  [
    'going back in a chat rolls it back',
    'streamB.goBackInChat.1cec2a',
    /откатить/i,
    /вернуться в чат/i,
  ],
  [
    'files in conflict are staged, not put into conflict',
    'streamB.stageTheInConflictFirst.9f0b2f',
    /добавьте в индекс/i,
    /созда/i,
  ],
  [
    'the owner approves again, the owner is not replaced',
    'streamB.requireNewOwnerApprovalForRepositoryReads.c9cf26',
    /снова.*одобрение владельца/i,
    /нового владельца/i,
  ],
  [
    'a folder is taken out of the access, not out of the chat',
    'streamB.takeOutOfThisChatSAccess.91415d',
    /из доступа/i,
  ],
  [
    'a file the agent made goes to the trash',
    'streamB.theAgentMadeItItGoesTo.03907a',
    /агент.*корзин/i,
  ],
  [
    'the sync menu lists deleted files, it does not delete them',
    'settings.SyncSettings.pause_share_deleted_files_disconnect.20903c85',
    /удалённые файлы/i,
    /удаление файлов/i,
  ],
  [
    'removing the key store does not read as removing the vault',
    'settings.SecretStoreSettings.the_store_could_not_be.76043571',
    /хранилище ключей/i,
  ],
  [
    'removing the key store everywhere names the key store',
    'settings.SecretStoreSettings.the_store_leaves_the_settings.b87b1814',
    /хранилище ключей/i,
  ],
  [
    'media is saved from the web, not after being deleted',
    'commands.save-media',
    /из интернета/i,
    /удал[её]нн/i,
  ],
  ['deleting everywhere says so', 'streamC.f8a2cbdf0279acb8', /удалить везде/i],
  ['held files are put back', 'streamC.aadf9df0b8f9e5a1', /вернуть/i, /удал/i],
  ['time left counts minutes', 'settings.sync.presentation.c42b56810e72964d', /\{minutes\} мин/],
]

describe('Russian strings where a wrong word costs something', () => {
  it.each(MEANS)('%s', (_what, key, says, never) => {
    expect(text(key)).toMatch(says)
    if (never) expect(text(key)).not.toMatch(never)
  })

  it('says one word for one thing on every screen', () => {
    // A markdown sale, a TV remote, a jogging run, a working area, a session as a film showing.
    const wrong =
      /уценк|пульт|пробег|прогон|рабоч\S+ област|(?<![а-яё])сеанс|перезагрузите компьютер|пул-реквест|электронн\S+ (чернил|бумаг)|поставщик/i
    const found = (Object.keys(russian) as MessageKey[])
      .filter((key) => wrong.test(text(key)))
      .map((key) => `${key}: ${text(key)}`)
    expect(found).toEqual([])
  })
})
