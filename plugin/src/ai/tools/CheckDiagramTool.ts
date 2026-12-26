import { buildDrawing } from '@/scene3d/drawing'
import { parseYaml } from 'obsidian'
import { buildEchartsOption, type ChartConfig } from '@/editor/chartOption'
import { buildScene } from '@/scene3d/geometry'
import { isDrawingScene, parseSceneBlock } from '@/scene3d/parse'
import type { AgentTool } from '../client'
import { renderDiagram } from '@/mermaid/renderMermaid'

/** Uses the same renderer as notes, without mounting anything or writing files. */
export function createCheckDiagramTool(): AgentTool {
  return {
    name: 'check_diagram',
    label: 'Check diagram',
    description:
      'Validate Mermaid or circuit source before writing a mermaid or pele fence. Start a circuit with circuit on its own line. Checks textbook symbols, wire waypoints and current or voltage annotations. Returns ok, diagram type and pixel size, plus any circuit warnings, or error, line, column and caret snippet. Reads only; does not write notes.',
    parameters: {
      type: 'object',
      properties: {
        format: {
          type: 'string',
          enum: ['abele-chart', 'abele-3d'],
          description: 'Set for physics block YAML.',
        },
        source: { type: 'string', description: 'Diagram source without the code fence.' },
      },
      required: ['source'],
    },
    execute: async (_id, params) => {
      if (typeof params.source !== 'string') throw new Error('source must be a string')
      if (params.format === 'abele-chart' || params.format === 'abele-3d') {
        let value: Record<string, unknown> = { ok: true, type: params.format }
        try {
          if (params.format === 'abele-chart') {
            if (params.source.length > 24000) throw new Error('Use at most 24,000 characters.')
            const config = parseYaml(params.source) as ChartConfig | null
            if (!config || (!config.series?.length && !config.panels?.length)) {
              throw new Error('Add series or panels containing series.')
            }
            buildEchartsOption(config)
          } else {
            const scene = parseSceneBlock(params.source)
            if (isDrawingScene(scene)) buildDrawing(scene)
            else buildScene(scene)
          }
        } catch (error) {
          value = {
            ok: false,
            error: error instanceof Error ? error.message : String(error),
            help: 'See chart_docs for working examples.',
          }
        }
        return { content: [{ type: 'text', text: JSON.stringify(value) }] }
      }
      const result = await renderDiagram(params.source, 'light')
      const value = result.ok
        ? {
            ok: true,
            type: result.type,
            width: result.width,
            height: result.height,
            warnings: result.warnings,
          }
        : result
      return { content: [{ type: 'text', text: JSON.stringify(value) }] }
    },
  }
}
