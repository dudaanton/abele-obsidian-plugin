import { expect, it } from 'vitest'
import { renderCircuit } from '../../src/circuit'
import { parseCircuit } from '../../src/circuit/parser'
import { placeCircuit } from '../../src/circuit/placement'
import { routeCircuit } from '../../src/circuit/routing'

const options = { idPrefix: 'review', theme: 'light' as const }

it.each([
  ['net', 'net "X\u0001": A.X B.X\nnet "X�": A.Y B.Y'],
  ['pin', 'net ONE: A.DATA B.X\nnet TWO: A."DATA " B.Y'],
])('rejects written %s aliases with an identical visible form', (_, statements) => {
  const { model, diagnostics } = parseCircuit('circuit\nA: block\nB: block\n' + statements)
  expect(model).toBeUndefined()
  expect(diagnostics).toContainEqual(
    expect.objectContaining({ line: 5, message: expect.stringContaining('line 4') })
  )
})

it('diagnoses equivalent component references at both declarations', () => {
  const { model, diagnostics } = parseCircuit('circuit\nA: block\nA\u200b: block')
  expect(model).toBeUndefined()
  expect(diagnostics).toContainEqual(
    expect.objectContaining({
      line: 3,
      message: expect.stringContaining('line 2'),
    })
  )
})

it('normalizes component values when reading the source', () => {
  const { model } = parseCircuit('circuit\nA: block " Filter\u200b   stage "')
  expect(model?.components[0].value).toBe('Filter stage')
})

it.each([
  'circuit\nA: block\nB: block\nnet X: A.OUT B.IN\nnet STATUS: B.STATUS',
  'circuit\nA: block\nB: block\npin A.V right\npin B.V left\nnet VCC: A.V B.V',
  [
    'circuit',
    ...Array.from({ length: 12 }, (_, i) => 'U' + i + ': block'),
    ...Array.from(
      { length: 11 },
      (_, i) => 'net N' + i + ' draw label: U' + i + '.OUT U' + (i + 1) + '.IN'
    ),
  ].join('\n'),
])('leaves room for named terminals %#', (source) => {
  expect(renderCircuit(source, options)).toMatchObject({ ok: true })
})

it('bounds large drawings and keeps full pin names in tooltips', () => {
  const name = 'W'.repeat(256)
  const pins = Array.from({ length: 500 }, (_, i) => 'A.' + i)
  const result = renderCircuit(
    'circuit\ndirection TB\nA: block\nnc A.' + name + ' ' + pins.join(' '),
    options
  )
  if (!result.ok) throw new Error('Expected a drawing')
  expect(result.width).toBeLessThanOrEqual(2048)
  expect(result.height).toBeLessThanOrEqual(2048)
  expect(result.width / result.height).toBeLessThanOrEqual(16)
  const box = /viewBox="([^"]+)"/.exec(result.svg)
  if (!box) throw new Error('Expected viewport')
  const [, , viewWidth, viewHeight] = box[1].split(' ').map(Number)
  expect(viewWidth).toBeLessThanOrEqual(2048)
  expect(viewHeight).toBeLessThanOrEqual(2048)
  expect(result.svg).toContain('<title>' + name + '</title>')
  expect(result.svg).toContain('…')
})

it('places a missing token before the comment', () => {
  expect(
    parseCircuit('circuit\nA: block\nnet X: # missing').diagnostics.find(
      ({ severity }) => severity === 'error'
    )
  ).toMatchObject({ line: 3, column: 8 })
})

it('ignores comments and allows more than 6 KiB of actual source', () => {
  const source = [
    'circuit',
    ...Array.from(
      { length: 60 },
      (_, i) => 'U' + i + ': block "' + 'sample component '.repeat(7) + '" # ' + 'c'.repeat(600)
    ),
  ].join('\n')
  expect(parseCircuit(source).model?.components).toHaveLength(60)
  expect(renderCircuit(source, options)).toMatchObject({ ok: true })
})

it('reserves named terminals across generated sides, styles and arrangements', () => {
  const sides = ['left', 'right', 'top', 'bottom']
  for (let seed = 0; seed < 32; seed++) {
    const source = [
      'circuit',
      'direction ' + (seed % 2 ? 'LR' : 'TB'),
      ...Array.from({ length: 3 + (seed % 4) }, (_, i) => 'U' + i + ': block'),
      'net SIGNAL: U0.OUT U1.IN',
      'net "Long status indicator ' + seed + '": U1.STATUS',
      'net "Supply rail ' + seed + '" as power: U0.VCC U1.VCC U2.VCC',
      'net "Named observation ' + seed + '" draw label: U0.SENSE U2.SENSE',
      ...['U0.VCC', 'U1.VCC', 'U2.VCC', 'U0.SENSE', 'U2.SENSE', 'U1.STATUS'].map(
        (pin, i) => 'pin ' + pin + ' ' + sides[(seed + i * (1 + (seed % 3))) % sides.length]
      ),
    ].join('\n')
    expect(renderCircuit(source, options), 'seed ' + seed).toMatchObject({ ok: true })
  }
})

it('separates components when facing labels cannot fit the initial gap', () => {
  const { model } = parseCircuit(`circuit
A: block
B: block
pin A.OUT right
pin B.IN left
net "Long named connection" draw label: A.OUT B.IN`)
  if (!model) throw new Error('Expected model')
  const placement = placeCircuit(model)
  const [a, b] = placement.parts
  const tight = a.x + a.width + 48
  const delta = tight - b.x
  b.x = tight
  for (const id of model.components[1].pins) placement.terminals[id].x += delta
  const route = routeCircuit(model, placement)
  expect(route.diagnostics).toEqual([])
  expect(route.labelsFit).toBe(true)
  expect(b.x).toBeGreaterThan(tight)
  expect(route.labels).toHaveLength(2)
})

it('preserves ordinary pin captions and the ends of long names', () => {
  const result = renderCircuit(
    'circuit\nA: block\nnc A.CONTROLLER_INPUT1 A.CONTROLLER_INPUT2 ' +
      'A.CONTROLLER_INPUT_CHANNEL_SIGNAL_01 A.CONTROLLER_INPUT_CHANNEL_SIGNAL_02',
    options
  )
  if (!result.ok) throw new Error(result.error)
  expect(result.svg).toContain('>CONTROLLER_INPUT1</text>')
  expect(result.svg).toContain('>CONTROLLER_INPUT2</text>')
  expect(result.svg).toMatch(/>CONTROLLER[^<]*…[^<]*01<\/text>/)
  expect(result.svg).toMatch(/>CONTROLLER[^<]*…[^<]*02<\/text>/)
})

it('draws full pin names when middle ellipses would make captions identical', () => {
  const names = ['CONTROLLER_INPUT_A_CHANNEL_SIGNAL', 'CONTROLLER_INPUT_B_CHANNEL_SIGNAL']
  const result = renderCircuit(
    'circuit\nA: block\nnc ' + names.map((name) => 'A.' + name).join(' '),
    options
  )
  if (!result.ok) throw new Error(result.error)
  for (const name of names) expect(result.svg).toContain('>' + name + '</text>')
})
