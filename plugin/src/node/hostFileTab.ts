import type { WorkspaceLeaf } from 'obsidian'

export interface HostFileTab {
  path: string
  line?: number
  endLine?: number
  initial: { text: string; version: string } | null
  read(): Promise<{ version: string }>
  save?: (text: string) => Promise<string>
}

export const hostFileTabs = new WeakMap<WorkspaceLeaf, HostFileTab>()
