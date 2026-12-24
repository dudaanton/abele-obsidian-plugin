/**
 * A Kindle (KF8, `.azw3`) book written byte by byte for the tests: its parts as skeletons with the
 * fragments poured into them, its stylesheets and drawings as flows, its pictures as records.
 */
import { strToU8 } from 'fflate'

export interface Kf8Part {
  /** The part's shell; its fragment goes in at `|`. */
  skeleton: string
  /** What is poured into the shell; a part without any is a shell alone. */
  fragment?: string
}

export interface Kf8Options {
  parts: Kf8Part[]
  /** `kindle:flow:0001`, `kindle:flow:0002`… */
  flows?: string[]
  /** `kindle:embed:0001`, `kindle:embed:0002`… */
  resources?: Uint8Array[]
  /** Bytes of text in one record. */
  recordSize?: number
}

const join = (parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

/** Big-endian 32-bit numbers and strings, one after another. */
const words = (...values: (number | string)[]): Uint8Array =>
  join(
    values.map((value) => {
      if (typeof value === 'string') return strToU8(value)
      const out = new Uint8Array(4)
      new DataView(out.buffer).setUint32(0, value)
      return out
    })
  )

/** A number in seven-bit groups, the last one marked. */
const varlen = (value: number): Uint8Array => {
  const out = [(value & 0x7f) | 0x80]
  for (let rest = value >>> 7; rest; rest >>>= 7) out.unshift(rest & 0x7f)
  return Uint8Array.from(out)
}

/** An index: its header record, its one record of entries, and its strings if it has any. */
function index(
  tags: [tag: number, values: number][],
  entries: { name: string; values: number[] }[],
  strings?: Uint8Array
): Uint8Array[] {
  const header = (idxt: number, count: number, cncx: number) =>
    words('INDX', 56, 0, 0, 0, idxt, count, 65001, 0, 0, 0, 0, 0, cncx)
  const tagx = join([
    words('TAGX', 12 + (tags.length + 1) * 4, 1),
    ...tags.map(([tag, values], i) => Uint8Array.from([tag, values, 1 << i, 0])),
    Uint8Array.from([0, 0, 0, 1]),
  ])
  const offsets: number[] = []
  let at = 56
  const rows = entries.map(({ name, values }) => {
    const row = join([
      Uint8Array.from([name.length]),
      strToU8(name),
      Uint8Array.from([(1 << tags.length) - 1]),
      ...values.map(varlen),
    ])
    offsets.push(at)
    at += row.length
    return row
  })
  const idxt = join([
    strToU8('IDXT'),
    Uint8Array.from(offsets.flatMap((offset) => [offset >> 8, offset & 0xff])),
  ])
  return [
    join([header(0, 1, strings ? 1 : 0), tagx]),
    join([header(at, entries.length, 0), ...rows, idxt]),
    ...(strings ? [strings] : []),
  ]
}

export function buildKf8(opts: Kf8Options): Uint8Array {
  const skeletons: { name: string; values: number[] }[] = []
  const fragments: { name: string; values: number[] }[] = []
  const flow: Uint8Array[] = []
  let at = 0
  opts.parts.forEach(({ skeleton, fragment }, i) => {
    const shell = strToU8(skeleton.replace('|', ''))
    skeletons.push({
      name: `SKEL${String(i).padStart(10, '0')}`,
      values: [fragment === undefined ? 0 : 1, at, shell.length],
    })
    flow.push(shell)
    const start = at
    at += shell.length
    if (fragment === undefined) return
    const text = strToU8(fragment)
    const insert = start + strToU8(skeleton.split('|')[0]).length
    fragments.push({
      name: String(insert).padStart(10, '0'),
      values: [0, fragments.length, 0, text.length],
    })
    flow.push(text)
    at += text.length
  })
  const flows = [join(flow), ...(opts.flows ?? []).map((text) => strToU8(text))]
  const raw = join(flows)
  const size = opts.recordSize ?? 4096
  const texts: Uint8Array[] = []
  for (let from = 0; from < raw.length; from += size) texts.push(raw.slice(from, from + size))

  let end = 0
  const fdst = words('FDST', 12, flows.length, ...flows.flatMap((f) => [end, (end += f.length)]))
  const skel = index(
    [
      [1, 1],
      [6, 2],
    ],
    skeletons
  )
  const frag = index(
    [
      [2, 1],
      [4, 1],
      [6, 2],
    ],
    fragments,
    join([varlen(1), strToU8('x')])
  )
  const fdstAt = 1 + texts.length
  const skelAt = fdstAt + 1
  const fragAt = skelAt + skel.length
  const resourceAt = fragAt + frag.length

  const title = strToU8('Kindle test')
  const exth = words('EXTH', 12 + 8 + title.length, 1, 503, 8 + title.length, 'Kindle test')
  const record0 = new Uint8Array(280 + exth.length)
  const v = new DataView(record0.buffer)
  v.setUint16(0, 1) // no compression
  v.setUint32(4, raw.length)
  v.setUint16(8, texts.length)
  v.setUint16(10, size)
  record0.set(strToU8('MOBI'), 16)
  for (const [offset, value] of [
    [20, 264], // header length
    [24, 2], // a book
    [28, 65001], // UTF-8
    [32, 0x4b46],
    [36, 8], // KF8
    [108, resourceAt],
    [128, 0x40], // EXTH follows
    [192, fdstAt],
    [196, flows.length],
    [244, 0xffffffff], // no contents
    [248, fragAt],
    [252, skelAt],
    [260, 0xffffffff], // no guide
  ])
    v.setUint32(offset, value)
  record0.set(exth, 280)
  return pdb([record0, ...texts, fdst, ...skel, ...frag, ...(opts.resources ?? [])])
}

/** Records put into a Palm database, the container of every Mobipocket and Kindle book. */
export function pdb(records: Uint8Array[]): Uint8Array {
  const head = new Uint8Array(78 + records.length * 8 + 2)
  const v = new DataView(head.buffer)
  head.set(strToU8('Test_book'), 0)
  head.set(strToU8('BOOKMOBI'), 60)
  v.setUint16(76, records.length)
  let offset = head.length
  records.forEach((record, i) => {
    v.setUint32(78 + i * 8, offset)
    v.setUint32(82 + i * 8, i * 2)
    offset += record.length
  })
  return join([head, ...records])
}
