import type { IncidentReason } from './mainRecovery'

const reasons: readonly string[] = [
  'crashed',
  'oom',
  'abnormal-exit',
  'memory-eviction',
  'killed',
  'gpu',
]
const actions = ['startup', 'open-chat', 'send', 'delegate'] as const

interface Sample {
  at: number
  heapUsed: number | null
  heapLimit: number | null
  privateKiB: number | null
  tabs: number
  working: number
  branches: number
  largestBytes: number
  action: (typeof actions)[number]
  ageMs: number
}

export interface DesktopIncident {
  at: number
  reason: IncidentReason
  recovered: boolean
  sample?: Sample
}

function numeric(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function optionalNumeric(value: unknown): value is number | null {
  return value === null || numeric(value)
}

function readSample(data: Record<string, unknown>, at: number): Sample | undefined {
  const { heapUsed, heapLimit, privateKiB, tabs, working, branches, largestBytes, action, ageMs } =
    data
  const knownAction = actions.find((value) => value === action)
  if (
    !optionalNumeric(heapUsed) ||
    !optionalNumeric(heapLimit) ||
    !optionalNumeric(privateKiB) ||
    !numeric(tabs) ||
    !numeric(working) ||
    !numeric(branches) ||
    !numeric(largestBytes) ||
    !numeric(ageMs) ||
    !knownAction
  )
    return
  return {
    at,
    heapUsed,
    heapLimit,
    privateKiB,
    tabs,
    working,
    branches,
    largestBytes,
    action: knownAction,
    ageMs,
  }
}

/** Match a terminated record to the latest earlier device sample, when one exists. */
export function parseIncidents(files: string[][]): DesktopIncident[] {
  const incidents: DesktopIncident[] = []
  const recovered = new Set<number>()
  const samples: Sample[] = []
  for (const lines of files) {
    for (const line of lines) {
      if (!line || line.length > 512) continue
      try {
        const data = JSON.parse(line) as Record<string, unknown> | null
        if (!numeric(data?.at) || data.at > 8.64e15) continue
        if (data.kind === 'recovered') recovered.add(data.at)
        if (
          data.kind === 'incident' &&
          typeof data.reason === 'string' &&
          reasons.includes(data.reason)
        ) {
          incidents.push({ at: data.at, reason: data.reason as IncidentReason, recovered: false })
        }
        if (data.kind === 'sample') {
          const sample = readSample(data, data.at)
          if (sample) samples.push(sample)
        }
      } catch {
        // A torn or malformed record has no diagnostic value.
      }
    }
  }

  samples.sort((a, b) => b.at - a.at)
  return incidents
    .sort((a, b) => b.at - a.at)
    .slice(0, 10)
    .map((incident) => ({
      ...incident,
      recovered: recovered.has(incident.at) && incident.reason !== 'gpu',
      sample: samples.find((sample) => sample.at <= incident.at),
    }))
}
