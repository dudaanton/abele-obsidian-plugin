import { Platform } from 'obsidian'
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
  if (Platform.isMobile) return undefined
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

interface HeapReading {
  used: number
  limit: number
}

export function scheduleHealthSamples(
  readHeap: () => HeapReading | undefined,
  sample: (heap: HeapReading | undefined) => void
): () => void {
  const first = window.setTimeout(() => sample(readHeap()), 0)
  let checks = 0
  const interval = window.setInterval(() => {
    const heap = readHeap()
    if (++checks % 6 === 0 || (heap && heap.limit > 0 && heap.used / heap.limit > 0.6)) {
      sample(heap)
    }
  }, 5000)
  return () => {
    window.clearTimeout(first)
    window.clearInterval(interval)
  }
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
  let v8Heap: HeapStatistics | undefined
  try {
    v8Heap = (load('v8') as { getHeapStatistics: HeapStatistics }).getHeapStatistics
  } catch {
    // Chromium can provide heap measurements without the V8 module.
  }
  const readHeap = (): HeapReading | undefined => {
    const { memory } = performance as Performance & {
      memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number }
    }
    if (memory) return { used: memory.usedJSHeapSize, limit: memory.jsHeapSizeLimit }
    const stats = v8Heap?.()
    if (stats) return { used: stats.used_heap_size, limit: stats.heap_size_limit }
  }
  let writing = false
  let stopped = false

  const sample = async (heap: HeapReading | undefined) => {
    if (writing || stopped) return
    writing = true
    try {
      files ??= deviceFiles(loadDeviceFs(load), binding.directory)
      currentFiles = files
      const now = Date.now()
      const host = process as typeof process & {
        getProcessMemoryInfo?: () => Promise<{ private?: number }>
      }
      const memory = await host.getProcessMemoryInfo?.().catch((): undefined => undefined)
      if (stopped) return
      await files.appendSample({
        kind: 'sample',
        at: now,
        contentsId,
        heapUsed: heap?.used ?? null,
        heapLimit: heap?.limit ?? null,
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

  const stopSampling = scheduleHealthSamples(readHeap, (heap) => {
    void sample(heap)
  })
  return () => {
    stopped = true
    stopSampling()
    if (currentFiles === files) currentFiles = undefined
    try {
      binding.release()
    } catch {
      // The window or bridge may already be gone.
    }
  }
}
