import type { DataAdapter } from 'obsidian'
import { EngineError } from '@abele/sync-sdk/core'
import { mobileBridgeRead } from './mobileBridgeRead'
import { NativeReadTimeout } from './nativeReadDeadline'
import { nativeChunkPort } from './vaultPathLinks'
import { probeSequentialFiles, type ProbeEvent } from './mobileSequentialSource'
import { probeResourceRanges } from './mobileResourceRanges'
import { probeResourceStream } from './mobileResourceStream'
import { stagingDirectory, reserveStagingPath } from './stagingDirectory'
import { makeParents } from './vaultFolders'

interface MobileFiles {
  readFile(options: { path: string; offset: number; length: number }): Promise<{ data: string }>
  stat(options: { path: string }): Promise<{ size: number }>
  readFileInChunks?(
    options: { path: string; offset: number; length: number; chunkSize: number },
    callback: (chunk: { data: string | null } | null, error?: { message: string } | string) => void
  ): Promise<string>
}
interface MobileAccess {
  files?: MobileFiles
}
interface MobileProbeResult {
  access: MobileAccess | null
  stream: Awaited<ReturnType<typeof probeResourceStream>>
  resource: Awaited<ReturnType<typeof probeResourceRanges>>
  sequential: Awaited<ReturnType<typeof probeSequentialFiles>>
}
const mobileFiles = (): MobileFiles | undefined =>
  typeof window === 'undefined'
    ? undefined
    : (window as unknown as { Capacitor?: { Plugins?: { Filesystem?: MobileFiles } } }).Capacitor
        ?.Plugins?.Filesystem
function decode(data: string, limit: number): Uint8Array {
  const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0
  if (data.length % 4 || (data.length / 4) * 3 - padding > limit)
    throw new EngineError('io', 'Native filesystem ignored the bounded read')
  const binary = atob(data)
  return Uint8Array.from(binary, (character) => character.charCodeAt(0))
}
export function readMobileChunk(
  files: MobileFiles,
  path: string,
  offset: number,
  length: number,
  signal?: AbortSignal,
  trace: (event: ProbeEvent) => void = () => {}
): Promise<Uint8Array> {
  signal?.throwIfAborted()
  const options = { path, offset, length }
  trace({ step: 'call', method: 'readFile', options })
  return mobileBridgeRead('readFile', path, () => files.readFile(options), signal).then(
    (result) => {
      trace({ step: 'result', method: 'readFile', result })
      signal?.throwIfAborted()
      return decode(result.data, length)
    }
  )
}

/** Which bounded reads this phone's host really supports. Owns the probes, their answers and
 * the host signature that retires them; reading a file stays with the caller. */
export class MobileFileAccess {
  private rangedMobile: Promise<MobileProbeResult> | undefined
  sequentialMobile: Awaited<ReturnType<typeof probeSequentialFiles>> = null
  streamMobile: Awaited<ReturnType<typeof probeResourceStream>> = null
  resourceMobile: Awaited<ReturnType<typeof probeResourceRanges>> = null
  private capabilitySource?: MobileFileAccess
  private capabilitySignature?: unknown[]
  constructor(
    private readonly disk: DataAdapter,
    private readonly assertOwned: () => void,
    private readonly configDir?: string,
    private readonly privateRoot?: string
  ) {}
  private get raw() {
    return nativeChunkPort(this.disk)
  }
  reuseCapabilitiesFrom(source: MobileFileAccess): void {
    this.capabilitySource = source
  }
  invalidateCapabilities(): void {
    this.capabilitySource?.invalidateCapabilities()
    this.rangedMobile = undefined
    this.sequentialMobile = null
    this.resourceMobile = null
    this.streamMobile = null
    this.capabilitySignature = undefined
  }
  private capabilityInputs(): unknown[] {
    const files = mobileFiles()
    // Native plugin proxies manufacture a fresh callable on every property read.
    // Own method/getter descriptors detect real replacements without making those
    // wrappers invalidate an overlapping probe forever. Proxy-only methods keep
    // their capability kind until the bridge/mapping changes or a fresh poll.
    const method = (key: string) => {
      if (!files) return undefined
      const descriptor = Object.getOwnPropertyDescriptor(files, key)
      return (
        descriptor?.value ??
        (descriptor && Reflect.get(descriptor, 'get')) ??
        typeof Reflect.get(files, key)
      )
    }
    let mapping: string
    try {
      mapping = this.mobilePath(
        stagingDirectory(this.configDir, this.privateRoot) + '/capability-check.tmp'
      )
    } catch {
      mapping = 'unavailable'
    }
    return [
      typeof window === 'undefined' ? undefined : Reflect.get(window, 'fetch'),
      files,
      method('stat'),
      method('readFile'),
      method('readFileInChunks'),
      method('copy'),
      method('getUri'),
      method('deleteFile'),
      method('mkdir'),
      method('readdir'),
      mapping,
    ]
  }
  mobilePath(path: string): string {
    if (this.raw.fullPath) return this.raw.fullPath(path)
    const resource = new URL(this.disk.getResourcePath(path))
    if (resource.protocol === 'file:') return new URL(resource.pathname, 'file://').href
    const prefix = '/_capacitor_file_/'
    if (
      resource.hostname === 'localhost' &&
      ['capacitor:', 'http:', 'https:'].includes(resource.protocol) &&
      resource.pathname.startsWith(prefix)
    )
      return new URL(resource.pathname.slice(prefix.length - 1), 'file://').href
    throw new EngineError('io', 'Native vault path mapping is unavailable')
  }
  /** No Directory is supplied: use the adapter's native path or Capacitor file resource URL.
   * Probe both mapping and offset/length against a tiny file, never against a large input. */
  async mobile(): Promise<MobileAccess | null> {
    this.assertOwned()
    if (this.capabilitySource) {
      const access = await this.capabilitySource.mobile()
      this.assertOwned()
      this.resourceMobile = this.capabilitySource.resourceMobile
      this.streamMobile = this.capabilitySource.streamMobile
      this.sequentialMobile = this.capabilitySource.sequentialMobile
      return access
    }
    const inputs = this.capabilityInputs()
    if (
      !this.capabilitySignature ||
      inputs.some((input, at) => input !== this.capabilitySignature?.[at])
    ) {
      this.invalidateCapabilities()
      this.capabilitySignature = inputs
    }
    const pending = (this.rangedMobile ??= this.runMobileProbe())
    const result = await pending.catch((error) => {
      // A lost bridge answer is transient, not proof that ranges are unsupported.
      if (this.rangedMobile === pending) this.rangedMobile = undefined
      throw error
    })
    if (this.rangedMobile !== pending) return this.mobile()
    this.resourceMobile = result.resource
    this.streamMobile = result.stream
    this.sequentialMobile = result.sequential
    return result.access
  }
  async diagnoseMobile(): Promise<{ available: boolean; mode: string; events: ProbeEvent[] }> {
    if (this.capabilitySource) return this.capabilitySource.diagnoseMobile()
    this.capabilitySignature = this.capabilityInputs()
    const events: ProbeEvent[] = []
    this.rangedMobile = this.runMobileProbe((event) => events.push(event))
    const available = await this.mobile()
    return {
      available: available !== null,
      mode: this.resourceMobile
        ? 'webview-ranges'
        : this.streamMobile
          ? 'cached-native-ranges'
          : this.sequentialMobile
            ? 'sequential'
            : available
              ? 'ranged'
              : 'unavailable',
      events,
    }
  }
  private async runMobileProbe(
    trace: (event: ProbeEvent) => void = () => {}
  ): Promise<MobileProbeResult> {
    const state: MobileProbeResult = {
      access: null,
      resource: null,
      stream: null,
      sequential: null,
    }
    state.access = await this.probeMobile(trace, state)
    return state
  }
  private async probeMobile(
    trace: (event: ProbeEvent) => void,
    state: MobileProbeResult
  ): Promise<MobileAccess | null> {
    state.sequential = null
    state.resource =
      typeof window === 'undefined' || typeof window.fetch !== 'function'
        ? null
        : await probeResourceRanges(
            this.disk,
            window.fetch.bind(window),
            trace,
            this.configDir,
            this.privateRoot
          )
    if (state.resource) {
      console.debug('[abele-sync] WebView file ranges verified')
      return {}
    }
    state.stream =
      typeof window === 'undefined' || typeof window.fetch !== 'function'
        ? null
        : await probeResourceStream(
            this.disk,
            window.fetch.bind(window),
            trace,
            this.configDir,
            this.privateRoot
          )
    if (state.stream) {
      console.debug('[abele-sync] cached native file ranges verified')
      return {}
    }
    const files = mobileFiles()
    trace({
      step: 'capabilities',
      stat: typeof files?.stat,
      readFile: typeof files?.readFile,
      readFileInChunks: typeof files?.readFileInChunks,
    })
    if ((!files?.readFile && !files?.readFileInChunks) || !files?.stat) return null
    state.sequential = await probeSequentialFiles(
      this.disk,
      files,
      trace,
      this.configDir,
      this.privateRoot
    )
    if (state.sequential) {
      console.debug('[abele-sync] native filesystem sequential chunks verified')
      return { files }
    }
    if (!files.readFile) return null
    const path = `${stagingDirectory(this.configDir, this.privateRoot)}/.abele-sync-${Math.random().toString(36).slice(2, 10).padEnd(8, '0')}.tmp`
    let created = false
    const release = reserveStagingPath(path)
    try {
      if (await this.disk.exists(path)) return null
      await makeParents(this.disk, path)
      this.assertOwned()
      trace({ step: 'create', path, bytes: 4 })
      await this.disk.writeBinary(path, new Uint8Array([11, 37, 89, 143]).buffer)
      created = true
      const absolute = this.mobilePath(path)
      trace({ step: 'call', method: 'stat', options: { path: absolute } })
      const stat = await mobileBridgeRead('stat', absolute, () => files.stat({ path: absolute }))
      trace({ step: 'result', method: 'stat', result: stat })
      const bytes = await readMobileChunk(files, absolute, 1, 2, undefined, trace)
      trace({ step: 'result', method: 'ranged-read', bytes: Array.from(bytes) })
      if (stat.size !== 4 || bytes.length !== 2 || bytes[0] !== 37 || bytes[1] !== 89) return null
      console.debug('[abele-sync] native filesystem bounded ranges verified')
      return { files }
    } catch (error) {
      trace({ step: 'error', message: error instanceof Error ? error.message : String(error) })
      console.debug('[abele-sync] native filesystem ranges unavailable', error)
      if (error instanceof NativeReadTimeout) throw error
      return null
    } finally {
      try {
        if (created) {
          this.assertOwned()
          await this.disk.remove(path)
          trace({ step: 'delete', path })
        }
      } finally {
        release()
      }
    }
  }
}
