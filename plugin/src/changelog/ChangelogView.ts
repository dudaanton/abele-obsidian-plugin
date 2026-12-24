import { t } from '@/i18n'
import { workspaceTab } from '@/helpers/workspaceTab'
import { ItemView, type App, type ViewStateResult } from 'obsidian'
import { reactive } from 'vue'
import Changelog from '@/components/changelog/Changelog.vue'
import { mountKit, type KitMount } from '@/components/obsidian/mount'
import readReleases from 'virtual:abele-changelog'
import { normalizeRange, type Range, type Release } from './model'

export const CHANGELOG_VIEW_TYPE = 'abele-changelog'
/** Read when the first tab opens and kept: the history does not change under a running plugin. */
let kept: Release[] | null = null
const releases = (): Release[] => (kept ??= readReleases())

export class ChangelogView extends ItemView {
  readonly model: { range: Range | null } = reactive({ range: null })
  private vue: KitMount | null = null
  getViewType(): string {
    return CHANGELOG_VIEW_TYPE
  }
  getDisplayText(): string {
    return t('screens.tabs.changelog')
  }
  getIcon(): string {
    return 'list'
  }
  async onOpen(): Promise<void> {
    this.contentEl.empty()
    this.contentEl.addClass('abele-changelog-view')
    this.vue = mountKit(
      this.contentEl.createDiv(),
      Changelog,
      { releases: releases(), model: this.model },
      { owner: this }
    )
  }
  async onClose(): Promise<void> {
    this.vue?.unmount()
    this.vue = null
  }
  async setState(state: unknown, result: ViewStateResult): Promise<void> {
    this.model.range = normalizeRange(
      (state as { range?: unknown } | null)?.range,
      releases()[0]?.version ?? '0.0.0'
    )
    await super.setState(state, result)
  }
  getState(): Record<string, unknown> {
    return { range: this.model.range }
  }
}

export async function openChangelog(app: App, range: Range | null = null): Promise<void> {
  const { workspace } = app
  const leaf = workspace.getLeavesOfType(CHANGELOG_VIEW_TYPE)[0] ?? workspaceTab(workspace)
  await leaf.setViewState({ type: CHANGELOG_VIEW_TYPE, active: true, state: { range } })
  await workspace.revealLeaf(leaf)
}
