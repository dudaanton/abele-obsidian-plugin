import { t } from '@/i18n'
import type { App } from 'obsidian'
import { TextInputSuggest } from './suggest'
import { watchSuggestionKeyboard } from './shareSuggestionKeyboard'
import { coveredBy, itemGlyph, itemName, itemPlace, type ShareItem } from '@/sync/shareSets'

export interface ShareItemSuggestOptions {
  /** Every folder, group and file that may be given. */
  choices: () => ShareItem[]
  /** What is already in the set: left out, and what it covers shown as covered. */
  taken: () => ShareItem[]
  /** What shows others as already inside; unset, all that is taken. */
  covers?: () => ShareItem[]
  /** The vault's quiet words; unset, it is for your own devices. */
  vaultNote?: string
  /** A group's members as words at the row's end, «12 notes»; empty for none. */
  members?: (item: ShareItem) => string
  replaceWithVault?: boolean
  onPick: (item: ShareItem) => void
}

/** Shared by the desktop popup and the phone's inline list. */
export function matchingShareItems(
  choices: ShareItem[],
  taken: ShareItem[],
  query: string,
  replaceWithVault = false
): ShareItem[] {
  const ids = new Set(taken.map((one) => one.id))
  const exact = query.trim().toLowerCase()
  const words = exact.split(/\s+/).filter(Boolean)
  const ranked: ShareItem[][] = [[], [], []]
  for (const one of choices) {
    if (
      ids.has(one.id) ||
      taken.some((item) => item.kind === one.kind && item.path === one.path) ||
      (one.kind === 'vault' && taken.length && !replaceWithVault)
    )
      continue
    const path = one.path.toLowerCase(),
      name = itemName(one).toLowerCase()
    if (!words.every((word) => (path + ' ' + name).includes(word))) continue
    // A folder can follow thousands of its children in the server inventory.
    // Keep exact choices ahead of substring matches before bounding the popup.
    const rank = exact && path === exact ? 0 : exact && name === exact ? 1 : 2
    if (ranked[rank].length < 50) ranked[rank].push(one)
  }
  return ranked.flat().slice(0, 50)
}

/**
 * The folders, groups and files of the vault to put in a share, by typing, as Obsidian's own
 * pickers list them: the kind as a glyph, the name, where it lies. One already inside a folder
 * of the set stays in the list, faint, saying which, and is not taken. The whole vault is only
 * offered alone. The list stays up after a pick, for taking several in a row.
 */
export class ShareItemSuggest extends TextInputSuggest<ShareItem> {
  private stopKeyboard?: () => void
  constructor(
    app: App,
    inputEl: HTMLInputElement,
    private readonly options: ShareItemSuggestOptions
  ) {
    super(app, inputEl)
  }

  getSuggestions(query: string): ShareItem[] {
    return matchingShareItems(
      this.options.choices(),
      this.options.taken(),
      query,
      this.options.replaceWithVault
    )
  }

  renderSuggestion(item: ShareItem, el: HTMLElement): void {
    el.dataset.shareKind = item.kind
    el.dataset.sharePath = item.path
    const popup = el.closest<HTMLElement>('.suggestion-container')
    if (popup && !this.stopKeyboard)
      this.stopKeyboard = watchSuggestionKeyboard(this.inputEl, popup)
    const covered = coveredBy(item, (this.options.covers ?? this.options.taken)())
    const place =
      item.kind === 'vault'
        ? (this.options.vaultNote ?? t('screens.share.ownDevices'))
        : itemPlace(item)
    this.rows.draw(el, {
      icon: itemGlyph(item),
      title: itemName(item),
      note: place,
      noteClass: 'abele-share-pick__path',
      noteTooltip: place,
      titleClass: covered ? 'abele-share-pick__covered' : undefined,
      aux: covered
        ? [
            {
              flair: t('screens.share.inside', { name: itemName(covered) }),
              cls: 'abele-share-pick__in',
            },
          ]
        : this.options.members?.(item)
          ? [{ flair: this.options.members(item), cls: 'abele-share-pick__in' }]
          : undefined,
    })
    el.toggleClass('is-disabled', !!covered)
    el.setAttribute('aria-disabled', covered ? 'true' : 'false')
  }

  selectSuggestion(item: ShareItem): void {
    if (coveredBy(item, (this.options.covers ?? this.options.taken)())) return
    this.inputEl.value = ''
    this.options.onPick(item)
    this.refresh()
  }

  close(): void {
    this.stopKeyboard?.()
    this.stopKeyboard = undefined
    super.close()
  }
}
