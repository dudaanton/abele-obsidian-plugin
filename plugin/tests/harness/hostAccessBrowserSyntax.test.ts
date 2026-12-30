import { expect, it } from 'vitest'
import { nodeWholeComputerScenario } from '../e2e/helpers/nodeWholeComputerScenario'
import { hostAccessProbe } from '../e2e/helpers/hostAccessProbe'
import { startNodeAgentTurn } from '../e2e/helpers/nodeAgentTurn'
import { columnShotProgram } from '../e2e/helpers/columnShots'
import { modalDismiss } from '../e2e/helpers/modalDismiss'

it.each([false, true])('finds and clicks controls when phone surfaces are %s', async (phone) => {
  const primary = document.createElement('div')
  const secondary = document.createElement('div')
  const root = phone ? secondary : primary
  const labels: string[] = []
  for (const [label, className] of [
    ['Access', 'abele-chat-input__scope'],
    ['Allow', ''],
    ['Close', 'modal-close-button'],
  ]) {
    const button = root.appendChild(document.createElement('button'))
    button.textContent = label
    button.className = className
    Object.defineProperty(button, 'getClientRects', { value: () => [{ width: 10 }] })
    Object.defineProperty(button, 'checkVisibility', { value: () => true })
    button.addEventListener('click', () => labels.push(label))
  }
  const program = hostAccessProbe(
    'Sample.abchat',
    `visible('.abele-chat-input__scope')[0]?.click();button('Allow')?.click();(${modalDismiss.toString()})(surfaces)?.click();`
  )
  const run = new Function('window', 'document', `return ${program}`)
  await run(
    {
      __abeleTest: { ChatService: { getInstance: () => ({ getSessionByFile: () => null }) } },
      __e2eHost: phone ? { surfaces: secondary } : undefined,
    },
    primary
  )
  expect(labels).toEqual(['Access', 'Allow', 'Close'])
})

it('emits valid browser programs for the host fixture and scripted tool turns', () => {
  expect(
    () =>
      new Function(
        `return ${hostAccessProbe('Sample.abchat', "await until('Allow approval button',()=>button('Allow'));return true;")}`
      )
  ).not.toThrow()
  expect(
    () =>
      new Function(
        `return ${startNodeAgentTurn('Sample.abchat', "[()=>({name:'node_command_run',params:{command:'echo sample'}})]")}`
      )
  ).not.toThrow()
})

it.each(['desktop', 'phone'])('parses every program emitted by the %s scenario', async (target) => {
  const scripts: string[] = []
  const parse = (script: string) => {
    scripts.push(script)
  }
  const receipts = [
    { change_id: 'sample-change' },
    { change_id: 'sample-create' },
    { state: 'exited', exit_code: 0 },
    { state: 'exited', exit_code: 1, stderr: 'sample hook final line' },
    { state: 'cancelled' },
    { state: 'cancelled' },
    { state: 'running' },
  ]
  const shots: string[] = []
  const capturePrograms: string[] = []
  let stopped = false
  let reloaded = false
  let restored = false
  await nodeWholeComputerScenario('/sample fixture/state', {
    async evalLong(script) {
      parse(script)
      if (script.includes('restored run becomes live')) expect(restored).toBe(true)
      if (script.includes('session.abort();return true;')) stopped = true
      if (script.includes('sample pid ([0-9]+)')) return '123'
      if (script === 'window.__sampleNodeActionTurn')
        return JSON.stringify({ calls: [{ result: JSON.stringify(receipts.shift()) }] })
      return 'true'
    },
    async reloadApp(script) {
      parse(script)
      reloaded = true
    },
    async restoreTransport() {
      expect(reloaded).toBe(true)
      expect(restored).toBe(false)
      restored = true
    },
    shot(name) {
      shots.push(name)
      if (target === 'desktop')
        capturePrograms.push(columnShotProgram(`/sample fixture/shots/${target}-${name}.png`))
    },
    processAlive: () => !stopped,
  })
  for (const script of [...scripts, ...capturePrograms])
    expect.soft(() => new Function(`return (${script})`), script).not.toThrow()
  expect(receipts).toHaveLength(0)
  expect(scripts).toHaveLength(42)
  expect(
    scripts.filter((script) => script.startsWith('(()=>{window.__sampleNodeActionTurn='))
  ).toHaveLength(7)
  expect(shots).toEqual([
    'setup-entry',
    'setup-access',
    'whole-computer-toggle',
    'access',
    'diff-approval',
    'edited',
    'create-approval',
    'file-link',
    'running',
    'collapsed-running',
    'growing',
    'finished',
    'failed-receipt',
    'collapsed-failed',
    'failed',
    'stopped',
    'chat-stop-running',
    'chat-stopped',
    'before-reload',
    'reloaded-running',
    'reloaded-stopped',
  ])
})
