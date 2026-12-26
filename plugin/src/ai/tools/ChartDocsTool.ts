import {
  currentLoopDrawing,
  magneticForceDrawing,
  pointChargeDrawing,
} from '@/scene3d/drawingExamples'
import type { AgentTool } from '../client'

const CHART_DOCS = `# abele-chart Codeblock Reference

Create charts in any note using a \`\`\`abele-chart\`\`\` codeblock with YAML configuration.

## Chart Types
\`line\`, \`bar\`, \`scatter\`, \`pie\`

## Basic Structure
\`\`\`yaml
type: line          # chart type (default: line)
height: 300         # pixel height (default: 300)
title: My Chart     # optional title
smooth: true        # smooth lines (default: false)
showDots: true      # show data points (default: true for data, false for formulas)
legend: false       # show legend (default: true when multiple series)
precision: 2        # decimal places in tooltip (default: 2)
xAxis: Time         # optional x-axis label
yAxis: Value        # optional y-axis label
series:
  - name: Series 1
    data: [[Jan, 10], [Feb, 20], [Mar, 15]]
\`\`\`

## Data Series
Each series can use either \`data\` (explicit points) or \`formula\` (mathematical expression).

### Explicit data
\`\`\`yaml
series:
  - name: Revenue
    data: [[Q1, 100], [Q2, 150], [Q3, 200], [Q4, 180]]
  - name: Costs
    data: [[Q1, 80], [Q2, 90], [Q3, 110], [Q4, 95]]
\`\`\`

### Numeric data (no labels)
\`\`\`yaml
xLabels: [Jan, Feb, Mar, Apr, May]
series:
  - name: Values
    data: [10, 25, 18, 30, 22]
\`\`\`

## Formulas
Use \`formula\` with mathematical expressions. Variable: \`x\`.
Define \`x\` range as \`[from, to]\` or \`[from, to, step]\`. Default step auto-generates ~200 points.

### Available functions
\`sin\`, \`cos\`, \`tan\`, \`asin\`, \`acos\`, \`atan\`,
\`sinh\`, \`cosh\`, \`tanh\`,
\`exp\`, \`log\` (natural), \`ln\` (alias for log), \`log2\`, \`log10\`,
\`sqrt\`, \`abs\`, \`ceil\`, \`floor\`, \`round\`,
\`pow\`, \`min\`, \`max\`,
\`ifElse(condition, valueIfTrue, valueIfFalse)\`

### Constants
\`PI\`, \`E\`

### Operators
- Arithmetic: \`+\`, \`-\`, \`*\`, \`/\`, \`^\` (power)
- Comparison: \`=\`, \`!=\`, \`<\`, \`>\`, \`<=\`, \`>=\` (return 1 or 0)
- Ternary: \`condition ? then : else\` (auto-converted to ifElse)

### Examples

Exponential decay:
\`\`\`yaml
type: line
x: [0, 50]
series:
  - name: S=5
    formula: exp(-x / 5)
  - name: S=10
    formula: exp(-x / 10)
\`\`\`

Trigonometric:
\`\`\`yaml
type: line
x: [-6.28, 6.28]
smooth: true
series:
  - name: sin(x)
    formula: sin(x)
  - name: cos(x)
    formula: cos(x)
\`\`\`

Quadratic:
\`\`\`yaml
type: line
x: [-5, 5, 0.1]
series:
  - name: y = x² - 3
    formula: x^2 - 3
\`\`\`

Piecewise function:
\`\`\`yaml
type: line
x: [-5, 5, 0.05]
series:
  - name: piecewise
    formula: "x < 0 ? -x : x^2"
\`\`\`

## Physics plots
Use named numeric parameters and axis titles with units. Panels share the horizontal domain.
Use positive bounds for logarithmic axes.

\`\`\`yaml
type: line
title: RL step response

params:
  R: 10
  L: 0.2
  U: 12
  tau: "L / R"

xAxis: t (s)
x:
  variable: t
  min: 0
  max: "5 * tau"
  samples: 401

panels:
  - yAxis: i (A)
    y:
      min: 0
    series:
      - name: "i(t)"
        formula: "U / R * (1 - exp(-t / tau))"
    markers:
      - x: tau
        label: "τ"
      - y: "U / R"
        label: "U/R"
    shade:
      - from: 0
        to: tau
        label: "First time constant"

  - yAxis: u_L (V)
    series:
      - name: "u_L(t)"
        formula: "U * exp(-t / tau)"
    markers:
      - x: tau
        label: "τ"

  - yAxis: W (J)
    y:
      min: 0
    series:
      - name: "W(t)"
        formula: "L / 2 * (U / R * (1 - exp(-t / tau)))^2"
\`\`\`

\`\`\`yaml
type: line
title: Lissajous figure
params:
  A: 2
  B: 1
  delta: "pi / 2"
xAxis: x (m)
yAxis: y (m)
aspect: equal
series:
  - name: Trajectory
    parametric:
      variable: t
      min: 0
      max: "2 * pi"
      samples: 601
      x: "A * sin(3 * t + delta)"
      y: "B * sin(2 * t)"
\`\`\`

\`\`\`yaml
type: line
title: Polar curve
aspect: equal
series:
  - name: Rose
    polar:
      variable: theta
      min: 0
      max: "2 * pi"
      samples: 721
      r: "2 * cos(3 * theta)"
\`\`\`

\`\`\`yaml
type: line
title: Inductive reactance
params:
  L: 0.02
xAxis: f (Hz)
yAxis: X_L (Ω)
x:
  variable: f
  min: 10
  max: 100000
  scale: log
  samples: 301
y:
  scale: log
series:
  - name: "X_L"
    formula: "2 * pi * f * L"
markers:
  - x: 1000
    label: "1 kHz"
\`\`\`

## Pie Charts
\`\`\`yaml
type: pie
series:
  - data: [[Groceries, 450], [Transport, 120], [Entertainment, 200], [Other, 80]]
\`\`\`

## Per-Series Type Override
\`\`\`yaml
type: line
xLabels: [Jan, Feb, Mar, Apr]
series:
  - name: Revenue
    data: [100, 150, 200, 180]
  - name: Trend
    type: bar
    data: [90, 120, 160, 170]
\`\`\`
## Three-dimensional scenes
Use the separate \`abele-3d\` fence. Each axis defines the visible interval in source units.
Use aspect: equal for equal spatial scale. Scenes open as still pictures. Select Rotate scene
to drag or pinch. Exit rotation restores the reproducible starting view.

A coil draws a helix and its field model approximates the winding with equally spaced
circular current loops in SI units. It omits leads, axial winding current and magnetic materials.
Use the id of a preceding coil as the field source.
Objects use successive theme colors unless given a hex color, such as color: "#336699".
Filled mathematical surfaces are shaded by height. Field lines show arrows by default
and end at the visible frame or close into a loop.

\`\`\`abele-3d
title: Wave surface
view:
  azimuth: 35
  elevation: 28
  zoom: 1

axes:
  x: { title: x, min: -4, max: 4 }
  y: { title: y, min: -4, max: 4 }
  z: { title: z, min: -1, max: 1 }

objects:
  - type: surface
    z: "sin(x) * cos(y)"
    samples: [65, 65]
    style: mesh
\`\`\`

\`\`\`abele-3d
title: Energy stored in an inductor
view:
  azimuth: 42
  elevation: 24
  zoom: 1

axes:
  x: { variable: L, title: "L (H)", min: 0, max: 2 }
  y: { variable: I, title: "I (A)", min: -3, max: 3 }
  z: { title: "W (J)", min: 0, max: 9 }

objects:
  - type: surface
    z: "L * I^2 / 2"
    samples: [49, 65]
    style: mesh
\`\`\`

\`\`\`abele-3d
title: Field of a solenoid
params:
  radius: 1
  length: 4
  turns: 12
  current: 1

view:
  azimuth: 36
  elevation: 20
  zoom: 1

aspect: equal

axes:
  x: { title: "x (m)", min: -3, max: 3 }
  y: { title: "y (m)", min: -3, max: 3 }
  z: { title: "z (m)", min: -4, max: 4 }

objects:
  - id: winding
    type: coil
    axis: z
    center: [0, 0, 0]
    radius: radius
    length: length
    turns: turns
    current: current

  - type: field-lines
    field:
      model: circular-loops
      source: winding
    seeds:
      from: [0.15, 0, 0]
      to: [0.9, 0, 0]
      count: 6
      rotations: 4
    arrows: true
    steps: 400
\`\`\`

\`\`\`abele-3d
title: Space curve and surface
axes:
  x: { min: -4, max: 4 }
  y: { min: -4, max: 4 }
  z: { min: -2, max: 3 }
aspect: equal
objects:
  - type: parametric-surface
    u: { min: 0, max: 2 * pi, samples: 49 }
    v: { min: 0, max: 2 * pi, samples: 25 }
    x: (2 + cos(v)) * cos(u)
    y: (2 + cos(v)) * sin(u)
    z: sin(v)
    style: mesh
  - type: curve
    t: { min: 0, max: 4 * pi, samples: 201 }
    x: 0.6 * cos(t)
    y: 0.6 * sin(t)
    z: t / 5
  - type: arrow
    from: [0, 0, 0]
    to: [0, 0, 2.8]
    label: z
\`\`\`

Objects also include parametric-surface (u, v bounds and x/y/z expressions), curve (t bounds
and x/y/z expressions), vectors (field x/y/z formulas and grid), wire (points), plane (center,
normal, size), arrow (from, to, optional label) and sphere (center and radius).

## Lecture drawings

Set look: drawing for orthographic SVG linework. Use points to give coordinates names.
Coordinates may refer to params. A wire with two points is a segment, and a wire with more
points is a polyline. Set line to solid, dashed, or dotted. Plane and element take center,
normal and size, with optional fill: true. Use circle with radius, or ring with radii:
[inner, outer]. Placement of an element on a plane or ring follows its center and normal.
Arrows take from and either to, direction or along: [first, last]. Add length with direction
or along, and projections as a list of direction vectors. Use angle or right-angle with
points: [first, vertex, last] and an optional radius. Use axes for three coordinate arrows.

Enclose a complete formula label or note in dollar signs and quote it in YAML. Prefer single
quotes for TeX; double-quoted YAML strings need escaped backslashes. Plain labels support
indices and superscripts. Set side to above, below, left or right, and offset in pixels.
Notes accept text, or a mapping with text and a corner (top-left, top-right, bottom-left,
bottom-right) or a fractional position [x, y] in the notes column. On narrow screens the notes
flow below the drawing.

\`\`\`abele-3d
${currentLoopDrawing}
\`\`\`

\`\`\`abele-3d
${pointChargeDrawing}
\`\`\`

\`\`\`abele-3d
${magneticForceDrawing}
\`\`\`


`

const exampleTitles = {
  lecture: 'Magnetic field on the axis of a current loop',
  pointCharge: 'Field components of a point charge',
  magneticForce: 'Force on a current in a magnetic field',
  rl: 'RL step response',
  panels: 'RL step response',
  parametric: 'Lissajous figure',
  polar: 'Polar curve',
  log: 'Inductive reactance',
  surface: 'Wave surface',
  curve3d: 'Space curve and surface',
  coil: 'Field of a solenoid',
}

function focusedExample(topic: unknown): string {
  if (typeof topic !== 'string' || !Object.hasOwn(exampleTitles, topic)) return CHART_DOCS
  const title = exampleTitles[topic as keyof typeof exampleTitles]
  for (const [example, language, source] of CHART_DOCS.matchAll(
    /^```(yaml|abele-3d)\n([\s\S]*?)^```/gm
  )) {
    if (source.startsWith(`title: ${title}\n`) || source.includes(`\ntitle: ${title}\n`)) {
      return language === 'yaml' ? example.replace('```yaml', '```abele-chart') : example
    }
  }
  return CHART_DOCS
}

export function createChartDocsTool(): AgentTool {
  return {
    name: 'chart_docs',
    label: 'Chart Docs',
    description:
      'Get the reference for abele-chart blocks (charts, function and physics plots, several panels, parametric, polar and log plots) and abele-3d blocks (surfaces, space curves, coils and vector fields, and textbook drawings in space with named points, vectors, angles and formulas). Call this before drawing any of them in a note or an answer. A topic returns one worked example.',
    parameters: {
      type: 'object',
      properties: { topic: { type: 'string', enum: Object.keys(exampleTitles) } },
    },
    execute: async (_id, params) => ({
      content: [{ type: 'text', text: focusedExample(params.topic) }],
    }),
  }
}
