import { Platform, type TFile } from 'obsidian'
import { UiError, uiMessage } from '@/i18n/streamBErrors'

const phoneChatLimit = 4 * 1024 * 1024

export function pageOpenChat(file: Pick<TFile, 'stat'>): boolean {
  return Platform.isPhone && file.stat.size > 16 * 1024 * 1024
}

export function deferChat(file: Pick<TFile, 'stat'>): boolean {
  return Platform.isPhone && file.stat.size > phoneChatLimit
}

export function requireSmallChat(file: TFile): void {
  if (file.extension === 'abchat' && deferChat(file))
    throw new UiError(uiMessage('streamBError.3fe6722d6b'))
}
