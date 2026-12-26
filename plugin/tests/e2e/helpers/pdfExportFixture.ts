import textbook from '../../fixtures/circuitTextbook.json'
import { currentLoopDrawing } from '../../../src/scene3d/drawingExamples'
import { drawingSvg } from '../../../src/drawing/drawingFile'

export const DRAWING = drawingSvg({
  items: [
    {
      id: 'sample-frame',
      type: 'shape',
      kind: 'rect',
      x1: 0,
      y1: 0,
      x2: 220,
      y2: 100,
      color: 'blue',
      size: 3,
    },
    {
      id: 'sample-label',
      type: 'text',
      x: 15,
      y: 20,
      text: 'Sample drawing',
      size: 20,
      color: 'black',
    },
  ],
})
const fence = (language: string, source: string) => `\`\`\`${language}\n${source}\n\`\`\``
export const MODEL = [
  'solid sample',
  'facet normal 0 0 1',
  'outer loop',
  'vertex 0 0 0',
  'vertex 10 0 0',
  'vertex 0 10 0',
  'endloop',
  'endfacet',
  'endsolid sample',
].join('\n')
const COLUMN_DIAGRAM = fence('mermaid', 'graph LR\nA[Sample column node] --> B[End]')
  .split('\n')
  .map((line) => '> > ' + line)
  .join('\n')
export const EMBEDDED_DIAGRAM = fence('pele', 'graph LR\nA[Sample embedded node] --> B[End]')
export const SLIDE_DIAGRAM = fence('mermaid', 'graph LR\nA[Sample slide node] --> B[End]')
const TALL_DIAGRAM = fence(
  'pele',
  [
    'graph TD',
    'A0[Sample tall start] --> A1',
    ...Array.from({ length: 47 }, (_, index) => `A${index + 1} --> A${index + 2}`),
    'A48 --> A49[Sample tall finish]',
  ].join('\n')
)
export const BODY = [
  '# Sample export',
  '## Diagram',
  fence('mermaid', 'graph LR\nA[Sample start] --> B[Sample finish]'),
  fence('pele', textbook.norton.replace('circuit\n', 'circuit\ntitle Norton equivalent\n')),
  '## Tall diagram',
  TALL_DIAGRAM,
  '## Chart',
  fence(
    'abele-chart',
    'title: Sample chart\nxLabels: [First, Middle, Last]\nseries:\n  - name: Sample values\n    data: [2, 7, 4]'
  ),
  fence(
    'abele-chart',
    `title: Sample transient
params: { tau: 0.02 }
x: { variable: t, min: 0, max: 0.1 }
panels:
  - series: [{ formula: "1 - exp(-t / tau)" }]
  - series: [{ formula: "exp(-t / tau)" }]`
  ),
  fence(
    'abele-3d',
    `title: Sample wave surface
axes:
  x: { min: -3, max: 3 }
  y: { min: -3, max: 3 }
  z: { min: -1, max: 1 }
objects:
  - type: surface
    z: sin(x) * cos(y)
    samples: [21, 21]`
  ),
  fence('abele-3d', currentLoopDrawing + "\n  - 'Sample drawing note'"),
  '## Gallery',
  ...['grid', 'masonry', 'column', 'slider'].flatMap((layout) => [
    `::abele-gallery{layout=${layout} height=120}::`,
    '![[sample-first.png|First picture]]\n![[sample-last.png|Last picture]]\n![[sample-first.png|Third picture]]',
  ]),
  '## Map',
  fence(
    'abele-map',
    'points:\n  - lat: 10\n    lon: 20\n    label: Sample stop\n  - lat: 11\n    lon: 22\n    label: Sample destination\n' +
      Array.from(
        { length: 60 },
        (_, i) => `  - lat: ${12 + i / 10}\n    lon: 23\n    label: Sample map point ${i + 1}\n`
      ).join('') +
      'lines:\n  - points: [[10, 20], [11, 22]]'
  ),
  '## Columns',
  '> [!abele-columns]\n> > [!abele-column] Left\n> > Sample left column\n> >\n' +
    COLUMN_DIAGRAM +
    '\n>\n> > [!abele-column] Right\n> > Sample right column',
  '> [!note]\n> ![[sample-embedded-diagram.md]]',
  '## Table and highlights',
  '| Item | Value |\n| --- | --- |\n| Sample row | 42 |',
  '=={red} Sample highlight==\n\n- [x] Sample checked item\n- [ ] Sample unchecked item',
  '## Canvas',
  '![[sample-diagram.canvas]]',
  '## Drawing',
  '![[sample-drawing.svg]]',
  '## Model',
  '![[sample-model.stl]]',
  '## Attachment',
  '![[sample-attachment.bin]]',
  '## Embedded PDF',
  '![[sample-pages.pdf]]',
  '![[sample-pages.pdf#page=2&selection=1,0,1,6]]',
  '## Embedded Word',
  '![[sample-document.docx]]',
  '## Embedded workbook',
  '![[sample-workbook.xlsx]]',
  '## Slides',
  '![[sample-slides.md]]',
  '## HTML view',
  fence(
    'abele-view',
    '<article><h3>Sample static view</h3><p>Sample view content</p><table><tr><td>Sample cell</td></tr></table></article>'
  ),
  '## Message card',
  fence(
    'abele-message',
    'chat: Sample chat.abchat\nmessage: sample-message\ntitle: Sample message\n---\nSample message body'
  ),
  '## Code card',
  fence(
    'abele-github',
    'url: https://github.com/example/sample/blob/main/sample.ts\nlabel: Sample code\nlang: ts\n---\n' +
      Array.from({ length: 80 }, (_, i) => `const sampleValue${i} = ${i}`).join('\n')
  ),
  ...[
    'abele-chart',
    'abele-map',
    'abele-calendar',
    'abele-timeline',
    'abele-find-and-replace',
  ].flatMap((type) => [
    `## Base ${type}`,
    fence(
      'base',
      `filters: 'file.inFolder("Sample PDF export/Rows")'\nviews:\n  - type: ${type}\n    name: Sample data\n    order: [file.name, note.value, note.date, note.coordinates]\n    dateProperty: note.date\n    coordinates: note.coordinates`
    ),
  ]),
].join('\n\n')
