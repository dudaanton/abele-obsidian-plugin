import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { coldCompactionFixture, coldCompactionOpen } from './helpers/chatCompactionColdProbe'
import { evalLong, reloadApp } from './helpers/obsidianCli'
import { ownScrollTaskCpu } from './helpers/scrollBlocking'
import { shotDir } from './helpers/shots'
import { requested, targets } from './helpers/target'

targets('desktop')

describe.runIf(requested('ABELE_MEASURE_COLD_COMPACTION'))('full-size cold compaction', () => {
  const path = `SampleColdCompaction-${randomUUID()}.abchat`
  let deadline = 0
  beforeAll(async () => {
    deadline = Date.now() + 600000
    await evalLong(coldCompactionFixture(path, 200, true), 600000)
    console.info('COLD_SCALE_SEEDED')
    await reloadApp()
    if (Date.now() >= deadline) throw new Error('Cold fixture setup exhausted the probe budget')
    console.info('COLD_SCALE_RELOADED')
  }, 660000)

  afterAll(async () => {
    await evalLong(
      `(async () => {
        const file = app.vault.getAbstractFileByPath(${JSON.stringify(path)});
        if (file) await app.fileManager.trashFile(file);
      })()`,
      30000
    ).catch((error: unknown) => {
      console.warn('Cold scale fixture cleanup could not reach the renderer', error)
    })
  }, 120000)

  it('opens a 100,600-message transcript on a fresh renderer without blocking', async () => {
    const progress = join(shotDir('abele-compaction'), 'cold-scale-phases.log')
    const result = JSON.parse(
      await evalLong(coldCompactionOpen(path, progress), Math.max(1, deadline - Date.now()))
    ) as {
      profile: Parameters<typeof ownScrollTaskCpu>[0]
      navigationStart: number
      tasks: Parameters<typeof ownScrollTaskCpu>[1]
      elapsed: number
      loaded: number
      archived: number
      latestId: string
    }
    const { profile, ...measurements } = result
    writeFileSync(
      join(shotDir('abele-compaction'), 'cold-scale-profile.json'),
      JSON.stringify(result)
    )
    const ownMs = ownScrollTaskCpu(profile, result.tasks, result.navigationStart)
    console.info('COLD_SCALE_PROFILE', JSON.stringify({ ...measurements, ownMs }))
    expect(result.loaded + result.archived).toBe(100600)
    expect(result.loaded).toBe(100)
    expect(result.latestId).toBe('sample-100600')
    expect(result.elapsed).toBeLessThan(3000)
    expect(profile.samples?.length).toBeGreaterThan(0)
    expect(ownMs).toBeLessThanOrEqual(50)
  }, 660000)
})
