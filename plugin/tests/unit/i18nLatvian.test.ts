import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { t } from '@/i18n'
import { catalogs } from '@/i18n/catalogs'
import type { MessageKey } from '@/i18n/types'
import { initializeLocale } from '../helpers/i18n'

const texts = Object.entries(catalogs.lv).flatMap(([key, value]) =>
  (typeof value === 'string' ? [value] : Object.values(value)).map((text) => ({ key, text }))
)
const found = (pattern: RegExp) =>
  texts.filter(({ text }) => pattern.test(text)).map(({ key, text }) => `${key}: ${text}`)

beforeEach(() => initializeLocale('lv'))
afterEach(() => initializeLocale('en'))

describe('Latvian words that change the meaning', () => {
  it.each([
    ['a git remote as a TV remote control', /tālvadīb/iu],
    ['a commit as a promise or a liability', /apņem|saistīb/iu],
    ['staged as performed on a stage', /iestudē/iu],
    ['a tool call as a bell', /zvan/iu],
    ['a menu as a restaurant menu', /ēdienkart/iu],
    ['General as an army general', /ģenerāli/iu],
    ['a pull request as an extraction', /vilkšanas pieprasījum/iu],
    ['a vault as a bank vault', /velve/iu],
    ['a branch as a company branch or a book chapter', /filiāl|nozares|publicēšanas nodaļ/iu],
    ['a turn as a rotation', /šo pagriezien|šis pagriezien/iu],
    ['a declined product name', /Obsidiān|Ābel/u],
  ])('never shows %s', (_, pattern) => {
    expect(found(pattern)).toEqual([])
  })

  it('uses one word for a chat, a vault, the trash and a branch', () => {
    expect(found(/tērzē|(?<!\p{L})čat/iu)).toEqual([])
    expect(found(/glabātuv/iu)).toEqual([])
    expect(found(/miskast/iu)).toEqual([])
    expect(found(/atzar(?!ojum)/iu)).toEqual([])
  })
})

describe('Latvian texts beside an action that can lose something', () => {
  const says = (key: MessageKey, ...parts: string[]) => {
    const text = catalogs.lv[key] as string
    for (const part of parts) expect(text, key).toContain(part)
  }

  it('says that discarded changes will be lost and staged ones stay', () => {
    says('streamB.whatChangedInSinceTheLastCommit.235fe2', 'tiks zaudētas', 'Indeksam', 'paliks')
    says('streamB.isNewAndNotCommittedDiscardingDeletes.a528f2', 'tiks dzēsts')
    expect(t('streamB.discard.eb1a70')).toBe('Atmest')
  })

  it('says that the remote still has the commits a push would replace', () => {
    says('streamB.replaceTheBranchOnTheRemote.a153c5', 'aizstāt', 'attālajā repozitorijā')
    says('streamB.wasRebasedAfterItWasPushedSo.8f5682', 'joprojām ir', 'aizstās šo kopiju')
  })

  it('separates restoring files, going back in the chat and sending to the trash', () => {
    says('streamB.putFilesBack.2a77d8', 'Atjaunot failus')
    says('streamB.putFilesBackAndGoBack.d25972', 'Atjaunot failus', 'atgriezties')
    says('streamB.goBackToThisMessageTheFiles.6c1885', 'faili paliek nemainīti')
    says('streamB.theAgentMadeItItGoesTo.03907a', 'izveidoja aģents', 'atkritnē')
    says('streamB.toTheTrash.55b6e4', 'atkritni')
    says('streamB.theAgentRemovedThisFolderItIs.bc8795', 'tiks izveidota no jauna')
  })

  it('names what the delete and remove buttons act on', () => {
    expect(t('settings.scripts.HeaderButtonsEditor.delete_header_button.bf829880')).toBe(
      'Dzēst galvenes pogu'
    )
    expect(t('settings.scripts.SelectionScriptsSettings.take_off_the_menu.c4b604ec')).toBe(
      'Noņemt no izvēlnes'
    )
    says('settings.SecretStoreSettings.the_store_leaves_the_settings.b87b1814', 'Atslēgu krātuve')
    says('settings.SecretStoreSettings.the_store_is_removed_from.7d71216a', 'Atslēgu krātuve')
  })

  it('asks for the owner approval again rather than for the approval of a new owner', () => {
    says('streamB.requireNewOwnerApprovalForRepositoryReads.c9cf26', 'atkal prasīt īpašnieka')
    expect(t('streamB.deny.05a2d7')).toBe('Noraidīt')
  })

  it('tells pausing from stopping, right from correct and publishing from a chapter', () => {
    expect(t('streamC.3899d9bf569a5bed')).toBe('Pauzēt (F6)')
    expect(t('streamC.801be36befade292')).toBe('Apturēt (Shift+F5)')
    expect(t('settings.QuickButtonSettings.right.883361d5')).toBe('Pa labi')
    expect(t('streamB.publishBranch.e1f596')).toBe('Publicēt zaru')
  })
})

describe('Latvian endings after a number', () => {
  it.each([
    [0, 'failu indeksā', 'nosūtāmu izmaiņu', 'tokenu'],
    [1, 'fails indeksā', 'nosūtāma izmaiņa', 'tokens'],
    [2, 'faili indeksā', 'nosūtāmas izmaiņas', 'tokeni'],
    [5, 'faili indeksā', 'nosūtāmas izmaiņas', 'tokeni'],
    [11, 'failu indeksā', 'nosūtāmu izmaiņu', 'tokenu'],
    [21, 'fails indeksā', 'nosūtāma izmaiņa', 'tokens'],
  ])('agrees with %i', (count, files, changes, tokens) => {
    expect(t('streamBCount.stagedFile', { count })).toBe(`${count} ${files}`)
    expect(t('sync.status.found', { count })).toMatch(new RegExp(`${count} ${changes}$`, 'u'))
    expect(t('streamBCount.token', { count })).toBe(`${count} ${tokens}`)
  })
})
