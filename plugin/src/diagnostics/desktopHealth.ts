import { deviceFiles, incidentWriter, loadDeviceFs, type DeviceFs } from './deviceFile'
import { healthActivity, markHealthAction } from './healthActivity'
import { installMainRecovery } from './mainRecovery'
import { parseIncidents } from './healthRecords'

type HeapStatistics = typeof import('node:v8').getHeapStatistics
type Main = typeof installMainRecovery
type Load = (name: string) => unknown
type Bind = (
  host: {
    app: Parameters<Main>[0] & { getPath(name: string): string }
    webContents: { fromId(id: number): Parameters<Main>[1] | undefined }
    BrowserWindow: { fromWebContents(wc: Parameters<Main>[1]): Parameters<Main>[2] | null }
  },
  fs: DeviceFs,
  id: number
) => { release: () => void; directory: string; contentsId: number } | undefined

const sources = () => `(function(host, fs, id) {
  const wc = host.webContents.fromId(id);
  const win = wc && host.BrowserWindow.fromWebContents(wc);
  if (!win) return;
  const directory = host.app.getPath('userData') + '/abele-diagnostics';
  const record = (${incidentWriter.toString()})(fs, directory);
  const clock = { setTimeout, clearTimeout, now: () => performance.now() };
  const legacyWindows = () => host.BrowserWindow.getAllWindows()
    .map(window => [window.webContents, window]);
  const release = (${installMainRecovery.toString()})(host.app, wc, win, record, clock, legacyWindows);
  if (release) return { release, directory, contentsId: id };
})`

export function bindDesktopRecovery(load: Load) {
  try {
    const remote = load('@electron/remote') as {
      require(name: string): unknown
      getCurrentWebContents(): { id: number }
    }
    const vm = remote.require('vm') as { runInThisContext(source: string): Bind }
    const bind = vm.runInThisContext(sources())
    return bind(
      remote.require('electron') as Parameters<Bind>[0],
      loadDeviceFs((name) => remote.require(name)),
      remote.getCurrentWebContents().id
    )
  } catch {
    // Desktop builds without the remote bridge simply omit diagnostics.
    return undefined
  }
}

interface ChatCounts {
  tabs: number
  working: number
  largestBytes: number
}

type Files = ReturnType<typeof deviceFiles>
let currentFiles: Files | undefined

export async function readDesktopIncidents() {
  return parseIncidents((await currentFiles?.read()) ?? [])
}

export function startDesktopHealth(chatCounts: () => ChatCounts): (() => void) | undefined {
  // Electron modules are only loaded after the caller's desktop check.
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- desktop host modules
  const load: Load = (name) => require(name)
  const binding = bindDesktopRecovery(load)
  if (!binding) return
  const { contentsId } = binding

  markHealthAction('startup')
  let files: Files | undefined
  let heap: HeapStatistics | undefined
  let writing = false
  let stopped = false

  const sample = async () => {
    if (writing || stopped) return
    writing = true
    try {
      files ??= deviceFiles(loadDeviceFs(load), binding.directory)
      currentFiles = files
      if (!heap) {
        try {
          heap = (load('v8') as { getHeapStatistics: HeapStatistics }).getHeapStatistics
        } catch {
          // Other counters are still available without V8 statistics.
        }
      }
      const now = Date.now()
      const stats = heap?.()
      const host = process as typeof process & {
        getProcessMemoryInfo?: () => Promise<{ private?: number }>
      }
      const memory = await host.getProcessMemoryInfo?.().catch((): undefined => undefined)
      if (stopped) return
      await files.appendSample({
        kind: 'sample',
        at: now,
        contentsId,
        heapUsed: stats?.used_heap_size ?? null,
        heapLimit: stats?.heap_size_limit ?? null,
        privateKiB: memory?.private ?? null,
        ...chatCounts(),
        ...healthActivity(now),
      })
    } catch {
      // Unavailable host metrics or device storage never interrupt the plugin.
    } finally {
      writing = false
    }
  }

  const tick = (): void => {
    void sample()
  }
  const first = window.setTimeout(tick, 0)
  const interval = window.setInterval(tick, 30_000)
  return () => {
    stopped = true
    window.clearTimeout(first)
    window.clearInterval(interval)
    if (currentFiles === files) currentFiles = undefined
    try {
      binding.release()
    } catch {
      // The window or bridge may already be gone.
    }
  }
}
