import type { WorkspaceLeaf } from 'obsidian'
import type { HostResult } from '@abele/node-client'

export async function readHostFileTab(
  read: (offset?: number) => Promise<HostResult<'host.v1.read'>>,
  line?: number
) {
  const first = await read()
  return line !== undefined && first.next !== undefined && line >= first.next ? read(line) : first
}

export interface HostFileTab {
  path: string
  line?: number
  endLine?: number
  initial: { text: string; version: string; offset: number } | null
  read(): Promise<{ version: string }>
  save?: (text: string) => Promise<string>
}

export const hostFileTabs = new WeakMap<WorkspaceLeaf, HostFileTab>()
