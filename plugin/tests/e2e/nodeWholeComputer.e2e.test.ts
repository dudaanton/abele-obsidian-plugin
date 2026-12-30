import { it } from 'vitest'
import { targets, TARGET } from './helpers/target'
import { startPairedNode } from './helpers/pairedNode'
import { evalLong, reloadApp } from './helpers/obsidianCli'
import { nodeWholeComputerScenario } from './helpers/nodeWholeComputerScenario'
import { columnShot } from './helpers/columnShots'
import { shotDir } from './helpers/shots'

targets('desktop', 'phone')
const shots = shotDir('abele-whole-computer')

it('reviews edits and follows whole-computer commands against a paired daemon', async () => {
  const node = await startPairedNode()
  try {
    await nodeWholeComputerScenario(node.state, {
      evalLong,
      reloadApp,
      restoreTransport: () => node.restoreTransport(),
      shot: (name) => columnShot(`${shots}/${TARGET}-${name}.png`),
      processAlive(pid) {
        try {
          process.kill(pid, 0)
          return true
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error
          return false
        }
      },
    })
  } finally {
    await node.close()
  }
}, 180000)
