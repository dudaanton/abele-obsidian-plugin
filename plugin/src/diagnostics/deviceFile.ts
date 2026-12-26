import type { IncidentRecord } from './mainRecovery'

export type DeviceFs = typeof import('node:fs')

// Both ports are loaded only after desktop host detection.
export function loadDeviceFs(load: (name: string) => unknown): DeviceFs {
  return load('fs') as DeviceFs
}

// Serialized into main. Only bounded device files in the fixed userData directory are accessed.
export function incidentWriter(fs: DeviceFs, directory: string) {
  const file = directory + '/incidents.jsonl'
  return (record: IncidentRecord) => {
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 })
    const line = '\n' + JSON.stringify(record) + '\n'
    if ((fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0) + line.length > 65_536) {
      fs.renameSync(file, file + '.old')
    }
    fs.appendFileSync(file, line, { mode: 0o600 })
  }
}

export function deviceFiles(fs: DeviceFs, directory: string) {
  const { promises } = fs
  const samples = directory + '/samples.jsonl'
  return {
    async appendSample(record: object) {
      await promises.mkdir(directory, { recursive: true, mode: 0o700 })
      // A leading newline isolates a torn previous append.
      const line = '\n' + JSON.stringify(record) + '\n'
      const size = await promises.stat(samples).then(
        (stat) => stat.size,
        (error: NodeJS.ErrnoException) => {
          if (error.code !== 'ENOENT') throw error
          return 0
        }
      )
      if (size + line.length > 65_536) await promises.rename(samples, samples + '.old')
      await promises.appendFile(samples, line, { mode: 0o600 })
    },
    async read() {
      const names = ['incidents.jsonl.old', 'incidents.jsonl', 'samples.jsonl.old', 'samples.jsonl']
      return Promise.all(
        names.map(async (name) => {
          try {
            const handle = await promises.open(directory + '/' + name, 'r')
            try {
              const buffer = new Uint8Array(66_560)
              const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
              // Exclude the last line unless it has its terminator.
              return new TextDecoder()
                .decode(buffer.subarray(0, bytesRead))
                .split('\n')
                .slice(0, -1)
            } finally {
              await handle.close()
            }
          } catch {
            return []
          }
        })
      )
    },
  }
}
