import { expect, it } from 'vitest'
import { evalLong } from './helpers/obsidianCli'
import { targets } from './helpers/target'

targets('phone')

it('shows every visible task title on first reveal and after reopening the drawer', async () => {
  const counts = await evalLong(
    `(async () => {
      const ws = app.workspace, type = 'abele-timeline-sidebar-view'
      const layout = ws.getLayout(), files = []
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
      const until = async (label, read) => {
        for (let i = 0; i < 150; i++) {
          const value = read()
          if (value) return value
          await wait(80)
        }
        throw Error('Timed out waiting for ' + label)
      }
      const collapse = async () => {
        ws.rightSplit.collapse()
        await until('closed drawer', () => ws.rightSplit.collapsed)
        await wait(400)
      }
      try {
        ws.detachLeavesOfType(type)
        await collapse()
        await until('empty timeline workspace', () => !ws.getLeavesOfType(type).length)
        const date = window.moment().format('YYYY-MM-DD')
        for (let n = 1; n <= 4; n++) {
          const name = 'Sample drawer task ' + n
          const text = '---\\ntype: task\\ndate: ' + date + '\\n---\\n' + name + '\\n'
          // A run stopped before its cleanup leaves these behind; only a note this probe wrote goes.
          const stale = app.vault.getAbstractFileByPath(name + '.md')
          if (stale) {
            const old = (await app.vault.read(stale)).replace(/^date: .*$/m, 'date: ' + date)
            if (old !== text) throw Error('Unowned note in the way: ' + stale.path)
            await app.vault.delete(stale)
          }
          files.push(await app.vault.create(name + '.md', text))
        }
        const tasks = window.__abeleTest.GlobalStore.getInstance().tasksList.value.tasks
        await until('dated tasks', () => files.every(f => tasks.get(f.path)?.dates.length))
        const reveal = async () => {
          await app.plugins.plugins.abele.activateView(type)
          return until('visible drawer rows with titles', () => {
            const leaf = ws.getLeavesOfType(type).find(l => l.getRoot() === ws.rightSplit)
            const panel = leaf?.view.containerEl.querySelector('.abele-timeline-sidebar')
            if (!panel || ws.rightSplit.collapsed) return
            const box = panel.getBoundingClientRect(), win = panel.ownerDocument.defaultView
            const rows = [...panel.querySelectorAll('.abele-timeline .abele-task-view')].filter(row => {
              const r = row.getBoundingClientRect()
              return r.width && r.height && r.bottom > Math.max(0, box.top) &&
                r.top < Math.min(win.innerHeight, box.bottom) && r.right > 0 && r.left < win.innerWidth
            })
            if (!rows.some(row => files.some(f => row.dataset.abeleAnchor === 'task:' + f.path))) return
            if (rows.every(row => row.querySelector('.abele-task-view__title')?.innerText.trim())) return rows.length
          })
        }
        const first = await reveal()
        await collapse()
        return JSON.stringify([first, await reveal()])
      } finally {
        try {
          ws.detachLeavesOfType(type)
          for (const file of files) if (app.vault.getAbstractFileByPath(file.path) === file) await app.vault.delete(file)
        } finally {
          await ws.changeLayout(layout)
        }
      }
    })()`,
    100000
  )
  const [first, reopened] = JSON.parse(counts)
  expect(first).toBeGreaterThan(0)
  expect(reopened).toBeGreaterThan(0)
}, 120000)
