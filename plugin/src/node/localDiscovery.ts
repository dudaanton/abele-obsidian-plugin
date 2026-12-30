import { UiError, uiMessage } from '@/i18n/streamBErrors'
import { Platform } from 'obsidian'
import { LocalDiscovery as WindowsLocalDiscovery, windowsDiscovery } from '@abele/node-client'
import { LocalDiscovery, type DesktopRuntime } from './localDiscoveryCore'
export type { LocalNode } from './localDiscoveryCore'
export function localNodeRegistrationUrl(endpoint: string): string {
  if (!/^ws:\/\/127\.0\.0\.1:\d+\/channel$/.test(endpoint))
    throw new UiError(uiMessage('streamBError.eed78d87c1'))
  const url = new URL(endpoint)
  if (!url.port || Number(url.port) < 1 || Number(url.port) > 65535)
    throw new UiError(uiMessage('streamBError.5f035cba63'))
  return `http://127.0.0.1:${url.port}`
}
/** The protected discovery implementation is shared with the node SDK; only this loader knows Obsidian. */
export function createLocalNodeDiscovery(
  desktop = Platform.isDesktopApp && !Platform.isMobile,
  windows = Platform.isWin
): Pick<LocalDiscovery, 'discover' | 'connect'> {
  const loadNative = () => {
    if (!desktop) throw new Error('desktop_only')
    const load = (window as unknown as { require?: (name: string) => unknown }).require
    if (!load) throw new Error('native_runtime_unavailable')
    return {
      load,
      runtime: {
        fs: load('fs'),
        net: load('net'),
        os: load('os'),
        path: load('path'),
        process: load('process'),
      } as DesktopRuntime,
    }
  }
  if (!windows) return new LocalDiscovery(desktop, () => loadNative().runtime)
  let adapter: ReturnType<typeof windowsDiscovery> | undefined
  return new WindowsLocalDiscovery(desktop, () => {
    const { load, runtime } = loadNative()
    const { env } = runtime.process as DesktopRuntime['process'] & {
      env: { LOCALAPPDATA?: string; SystemRoot?: string }
    }
    const { LOCALAPPDATA, SystemRoot } = env
    if (!LOCALAPPDATA || !SystemRoot || !runtime.path.isAbsolute(SystemRoot))
      throw new Error('unprotected_local_runtime')
    const { execFileSync } = load('child_process') as {
      execFileSync: Parameters<typeof windowsDiscovery>[2]
    }
    adapter ??= windowsDiscovery(
      runtime.path.join(LOCALAPPDATA, 'AbeleNode-state'),
      runtime.path.join(SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      execFileSync
    )
    return { ...runtime, windows: adapter }
  })
}
