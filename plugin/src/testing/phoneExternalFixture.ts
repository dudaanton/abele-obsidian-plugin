import { parseProjection, recognizeProjection } from '../sync/external/projection'

const decoder = new TextDecoder('utf-8', { fatal: true })
const syntheticRoot = /^Sync fixtures [a-f0-9]{8}$/
const names = new Set([
  'sample-embeds.md',
  'sample-image.png',
  'sample-image.png.abele-ref',
  'sample-video.mp4',
  'sample-video.mp4.abele-ref',
  'sample-document.pdf',
  'sample-document.pdf.abele-ref',
  'sample-offline.md',
  'sample-remote.bin',
  'sample-remote.bin.abele-ref',
])

const largeOriginal = 'sample-large.bin'
const largeStub = largeOriginal + '.abele-ref'
const largeSize = 200 * 1024 * 1024
// SHA-256 of the fixture’s 200 one-MiB blocks filled with their zero-based block index.
const largeSha = 'a1cdeea403c9a6841fd7468eb3c41bd82a8ee1a4a02684214353cb0d7271ff6a'

async function ownsLargeFixture(
  port: PhoneExternalFixturePort,
  root: string,
  files: readonly string[]
): Promise<boolean> {
  const original = root + '/' + largeOriginal
  const stub = root + '/' + largeStub
  if (
    new Set(files).size !== files.length ||
    files.some((path) => path !== original && path !== stub)
  )
    return false
  if (files.includes(stub)) {
    const bytes = await port.read(stub)
    try {
      const projection = parseProjection(bytes)
      const raw = JSON.parse(text(bytes) ?? '') as { mime?: string }
      if (
        projection.path !== original ||
        projection.size !== largeSize ||
        projection.sha256 !== largeSha ||
        raw.mime !== 'application/octet-stream' ||
        projection.offloadedAt === undefined ||
        projection.preview !== undefined ||
        projection.width !== undefined ||
        projection.height !== undefined ||
        projection.duration !== undefined
      )
        return false
    } catch {
      return false
    }
  }
  if (files.includes(original)) {
    const identity = await port.fingerprint?.(original, largeSize)
    return identity?.size === largeSize && identity.sha === largeSha
  }
  return files.includes(stub)
}

function text(bytes: Uint8Array): string | null {
  try {
    return decoder.decode(bytes)
  } catch {
    return null
  }
}

function projection(bytes: Uint8Array, path: string): boolean {
  if (!recognizeProjection(bytes)) return false
  try {
    const value = JSON.parse(text(bytes) ?? '') as Record<string, unknown>
    return value.format === 'abele.external' && value.schema === 1 && value.path === path
  } catch {
    return false
  }
}

/** Public fixture bytes require their own proof; a folder name never grants deletion. */
export function ownedPhoneExternalFixture(
  root: string,
  files: readonly { path: string; bytes: Uint8Array }[]
): boolean {
  if (!syntheticRoot.test(root) || files.length < 2 || files.length > names.size) return false
  const seen = new Set<string>()
  let note = false
  let stub = false
  for (const file of files) {
    if (!file.path.startsWith(root + '/') || file.bytes.length > 128 * 1024) return false
    const name = file.path.slice(root.length + 1)
    if (!names.has(name) || seen.has(name)) return false
    seen.add(name)
    const value = text(file.bytes)
    if (name === 'sample-embeds.md') {
      if (
        value !==
        `# Sample attachments\n\n![[${root}/sample-image.png]]\n\n![[${root}/sample-document.pdf]]\n`
      )
        return false
      note = true
    } else if (name === 'sample-offline.md') {
      if (value !== `![[${root}/sample-remote.bin]]`) return false
      note = true
    } else if (name.endsWith('.abele-ref')) {
      if (!projection(file.bytes, root + '/' + name.slice(0, -'.abele-ref'.length))) return false
      stub = true
    } else if (name === 'sample-image.png') {
      if (
        file.bytes.length < 24 ||
        ![137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => file.bytes[index] === byte) ||
        new DataView(file.bytes.buffer, file.bytes.byteOffset).getUint32(16) !== 320 ||
        new DataView(file.bytes.buffer, file.bytes.byteOffset).getUint32(20) !== 180
      )
        return false
    } else if (name === 'sample-video.mp4') {
      if (value !== 'sample video fixture bytes') return false
    } else if (name === 'sample-document.pdf') {
      if (value !== 'sample document fixture bytes') return false
    } else if (name === 'sample-remote.bin') {
      if (value !== 'sample original bytes' && value !== 'sample newer server bytes') return false
    }
  }
  if (!note || !stub) return false
  if (seen.has('sample-embeds.md') && seen.has('sample-offline.md')) return false
  for (const name of [
    'sample-image.png',
    'sample-video.mp4',
    'sample-document.pdf',
    'sample-remote.bin',
  ])
    if (seen.has(name) && seen.has(name + '.abele-ref')) return false
  return true
}

export interface PhoneExternalFixturePort {
  list(path: string): Promise<{ files: string[]; folders: string[] }>
  read(path: string): Promise<Uint8Array>
  fingerprint?(path: string, size: number): Promise<{ size: number; sha: string } | null>
  remove(path: string): Promise<void>
}

/** Exact synthetic content permits removing crashed public stubs before their ledger is wiped. */
export async function clearOwnedPhoneExternalFixtures(
  port: PhoneExternalFixturePort
): Promise<string[]> {
  const roots = await port.list('')
  const removed: string[] = []
  for (const root of roots.folders) {
    if (!syntheticRoot.test(root)) continue
    const children = await port.list(root)
    const large = children.files.some(
      (path) => path === root + '/' + largeOriginal || path === root + '/' + largeStub
    )
    if (
      !large &&
      !children.files.some((path) =>
        /\/(?:sample-embeds\.md|sample-offline\.md|[^/]+\.abele-ref)$/.test(path)
      )
    )
      continue
    if (children.folders.length || children.files.length > names.size)
      throw new Error('unproved external fixture: ' + root)
    const owned = large
      ? await ownsLargeFixture(port, root, children.files)
      : ownedPhoneExternalFixture(
          root,
          await Promise.all(
            children.files.map(async (path) => ({ path, bytes: await port.read(path) }))
          )
        )
    if (!owned) throw new Error('unproved external fixture: ' + root)
    await port.remove(root)
    removed.push(root)
  }
  return removed
}
