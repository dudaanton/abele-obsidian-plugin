import { t } from '@/i18n'
import type { Menu, TFile } from 'obsidian'
import { GlobalStore } from '@/stores/GlobalStore'

export function chatImageLink(file: TFile): string {
  const { app } = GlobalStore.getInstance()
  return app.fileManager?.generateMarkdownLink?.(file, '') ?? `[[${file.path}]]`
}

export function addChatImageLinkActions(menu: Menu, link: string, insert?: (link: string) => void) {
  if (insert) {
    menu.addItem((item) =>
      item.setTitle(t('screens.chatAttach.insertLink')).setIcon('link').onClick(() => insert(link))
    )
  }
  menu.addItem((item) =>
    item.setTitle(t('screens.chatAttach.copyLink')).setIcon('copy').onClick(() => {
      void navigator.clipboard.writeText(link)
    })
  )
}
