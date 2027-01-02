import { z } from 'zod'
import type { AgentTool, AgentToolResult } from '../client'
import type { UserContentPart } from '../client/types'
import { GlobalStore } from '@/stores/GlobalStore'
import { appOf, scopeOf, type ToolContext } from '../toolContext'
import { guardChatWrite } from './chatWriteGuard'
import { canvasPath, ObsidianCanvasStore } from '@/canvas/obsidianStore'
import type { CanvasWriteTool, CanvasProposalOwner } from '@/canvas/documentRegistry'
import {
  createCanvasGraph,
  graphInputSchema,
  planCanvasEdit,
  planCanvasLayout,
} from '@/canvas/core/service'
import { CanvasEditError, editCanvas, operationSchema } from '@/canvas/core/edit'
import { renderedCard } from '@/canvas/measureAdapter'
import type { MeasureCard } from '@/canvas/core/authoring'
import { validateStyle } from '@/canvas/core/authoring'
import type { CanvasGraph, CanvasNode } from '@/canvas/core/model'
import { layoutOptionsSchema } from '@/canvas/core/layout'
import { canvasOutline } from '@/canvas/core/read'
import { editCanvasSteps, stepOperationSchema } from '@/canvas/core/steps'
import { serializeCanvas } from '@/canvas/core/model'
import { canvasLabels } from '@/canvas/core/labels'
import { lintCanvas } from '@/canvas/core/lint'
import { bundledMermaid } from '@/canvas/mermaidAdapter'
import { canvasPicture, hostMetrics } from '@/canvas/pictureAdapter'
import { exportCanvas, exportPath } from '@/canvas/exportAdapter'
import { createImportExcalidrawTool } from './ExcalidrawTool'

const path = z.string().describe('Exact vault-relative .canvas path')
const revision = z
  .string()
  .min(1)
  .describe(
    'Revision from canvas_read or the last successful canvas write; stale revisions are refused'
  )
const recoveryInputSchema = z
  .object({
    path,
    revision,
    recovery: z.enum(['retry', 'reapply', 'discard']),
    proposal: z.string().min(1),
  })
  .strict()
function proposalOwner(ctx: ToolContext | undefined, tool: CanvasWriteTool): CanvasProposalOwner {
  return { actor: JSON.stringify([ctx?.session?.id ?? null, ctx?.agentId ?? null]), tool }
}
async function recoverProposal(
  tool: CanvasWriteTool,
  key: string,
  params: z.output<typeof recoveryInputSchema>,
  signal?: AbortSignal,
  ctx?: ToolContext
): Promise<AgentToolResult> {
  const result = await new ObsidianCanvasStore(GlobalStore.getInstance().app, appOf(ctx)).recover(
    key,
    params.revision,
    params.proposal,
    params.recovery,
    proposalOwner(ctx, tool),
    signal
  )
  return {
    ...answer({
      path: key,
      revision: result.revision,
      recovered: result.recovery,
      warnings: lintCanvas(result.after),
      ...(result.warning ? { storageWarning: result.warning } : {}),
    }),
    details: {
      path: key,
      diff: { old: serializeCanvas(result.before), new: serializeCanvas(result.after) },
    },
  }
}
const recoveryHelp =
  ' A failed agent proposal is reported by canvas_read(state.recovery). To recover it explicitly, use this same tool with {path,revision,recovery:retry|reapply|discard,proposal}, without ordinary edit/layout/step arguments. Retry publishes only on its unchanged baseline; reapply reruns its structured operation on the latest baseline; discard does not write the file. The original agent/chat and this tool permission are required; human drafts are never recovered implicitly.'
const measurementKey = (node: CanvasNode) =>
  JSON.stringify([node.id, node.text, node.file, node.subpath])
async function prepareFits(
  graph: CanvasGraph,
  ops: z.output<typeof operationSchema>[],
  path: string,
  ctx?: ToolContext,
  signal?: AbortSignal
) {
  const rendered = new Map<string, Awaited<ReturnType<typeof renderedCard>>>()
  const dimensions = new Map<string, ReturnType<MeasureCard>>()
  const dimensionKey = (node: CanvasNode) =>
    JSON.stringify([measurementKey(node), node.width, node.styleAttributes?.shape])
  const release = () => {
    for (const card of rendered.values()) card.release()
  }
  const measure: MeasureCard = (node) => {
    const card = rendered.get(measurementKey(node))
    if (!card) throw new Error('Card changed during measurement; read the canvas again')
    const result = card.measure(node)
    dimensions.set(dimensionKey(node), result)
    return result
  }
  let opIndex = 0
  try {
    for (const [index, op] of ops.entries()) {
      opIndex = index
      if (op.op === 'fit')
        for (const id of op.ids) {
          const node = graph.nodes.find((n) => n.id === id)
          if (!node) throw new Error(`Unknown id ${id}`)
          const key = measurementKey(node)
          if (!rendered.has(key))
            rendered.set(
              key,
              await renderedCard(
                GlobalStore.getInstance().app,
                node,
                path,
                (p) => scopeOf(ctx).isInScope(p),
                signal
              )
            )
        }
      graph = editCanvas(graph, [op], measure).graph
    }
    release()
    return (node: CanvasNode) => {
      const size = dimensions.get(dimensionKey(node))
      if (!size) throw new Error('Card content or width changed; read and fit again')
      return size
    }
  } catch (error) {
    release()
    throw new CanvasEditError(opIndex, error)
  }
}
const region = z
  .object({
    x: z.number(),
    y: z.number(),
    width: z.number().positive(),
    height: z.number().positive(),
  })
  .strict()
const answer = (value: unknown): AgentToolResult => ({
  content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }],
})
function scoped(input: string, ctx?: ToolContext): string {
  const key = canvasPath(input)
  if (!scopeOf(ctx).isInScope(key))
    throw new Error(`Access denied: ${key} is outside this chat's scope`)
  return key
}
function toolParameters(schema: z.ZodType) {
  const json = z.toJSONSchema(schema, { io: 'input' })
  if (!json.anyOf) return json
  // Providers require an object root. The Zod union still enforces the exact command/recovery alternatives.
  const { anyOf, ...rest } = json
  const properties = Object.assign({}, ...anyOf.map((alternative) => alternative.properties ?? {}))
  return {
    ...rest,
    type: 'object',
    properties,
    required: ['path', 'revision'],
    additionalProperties: false,
  }
}
function nestedIssues(issues: z.ZodError['issues']): z.ZodError['issues'] {
  return issues.flatMap((issue) => [
    issue,
    ...(issue.code === 'invalid_union' ? nestedIssues(issue.errors.flat()) : []),
  ])
}
function definition<T extends z.ZodType>(
  name: string,
  label: string,
  description: string,
  schema: T,
  run: (params: z.output<T>, signal?: AbortSignal, ctx?: ToolContext) => Promise<AgentToolResult>
): AgentTool {
  return {
    name,
    label,
    category: 'Canvas',
    description,
    parameters: toolParameters(schema),
    execute: async (_id, params, signal, ctx) => {
      signal?.throwIfAborted()
      let parsed: z.output<T>
      try {
        if (
          name === 'canvas_edit' &&
          params &&
          typeof params === 'object' &&
          'ops' in params &&
          Array.isArray(params.ops)
        ) {
          params.ops.forEach(
            (
              op: {
                styleAttributes?: unknown
                patch?: { styleAttributes?: unknown }
                node?: { styleAttributes?: unknown }
              },
              index: number
            ) => {
              const style =
                op?.styleAttributes ?? op?.patch?.styleAttributes ?? op?.node?.styleAttributes
              if (style !== undefined)
                try {
                  validateStyle(style)
                } catch (error) {
                  throw new CanvasEditError(index, error)
                }
            }
          )
        }
        parsed = schema.parse(params)
      } catch (error) {
        if (name === 'canvas_edit' && error instanceof z.ZodError) {
          const path = nestedIssues(error.issues).find(
            (issue) => issue.path[0] === 'ops' && typeof issue.path[1] === 'number'
          )?.path
          if (path) throw new CanvasEditError(path[1] as number, error)
        }
        throw error
      }
      return run(parsed, signal, ctx)
    },
  }
}
export function createCanvasTools(): AgentTool[] {
  return [
    definition(
      'canvas_read',
      'Read canvas',
      'Read a JSON Canvas diagram and its write revision by stable ids, as a compact outline with group hierarchy, edges, free line/arrow primitives and pen/marker strokes (ink with stable ids, points, style, node attachment, authoring frame, world transform and bounds), stored steps and deterministic lint. detail=full includes geometry, painted labelBox world rectangles for labelled edges/lines, and all retained extension fields. Warnings include covered-edge-label (ids: connection, card; endpoints included) and overlapping-edge-labels. region filters the outline; step (one-based) shows cumulative revealed content and camera/narration. Works without an open tab; read-only. Open Abele sessions expose pending graph content and state (generation, dirty, busy, conflict, native writer presence and failed-proposal recovery instructions); a pending read never commits text. Node/edge array order preserves stacking, not identity.',
      z
        .object({
          path,
          detail: z.enum(['outline', 'full']).default('outline'),
          step: z.number().int().positive().optional(),
          region: region.optional(),
          measure: z
            .array(z.string().min(1))
            .min(1)
            .max(100)
            .optional()
            .describe(
              'Measure rendered text/Markdown cards at current width, without writing. Returns fitted outer dimensions for cards or painted labelBox world rectangles for labelled edge/free-line ids. Embedded media is refused.'
            ),
        })
        .strict(),
      async (params, _signal, ctx) => {
        const key = scoped(params.path, ctx),
          store = new ObsidianCanvasStore(GlobalStore.getInstance().app)
        const snapshot = await store.snapshot(key)
        const measurements = []
        const metrics = hostMetrics()
        const labels = new Map(
          canvasLabels(snapshot.graph, metrics).map((label) => [label.id, label.box])
        )
        for (const id of params.measure ?? []) {
          const node = snapshot.graph.nodes.find((n) => n.id === id)
          if (!node) {
            const labelBox = labels.get(id)
            if (!labelBox) throw new Error(`Unknown or unlabelled id ${id}`)
            measurements.push({ id, labelBox })
            continue
          }
          const card = await renderedCard(
            GlobalStore.getInstance().app,
            node,
            key,
            (p) => scopeOf(ctx).isInScope(p),
            _signal
          )
          try {
            measurements.push({ id, ...card.measure(node) })
          } finally {
            card.release()
          }
        }
        return answer({
          ...canvasOutline(snapshot.graph, params, metrics),
          revision: snapshot.revision,
          ...(params.measure ? { measurements } : {}),
          ...(snapshot.state ? { state: snapshot.state } : {}),
        })
      }
    ),
    definition(
      'canvas_create',
      'Create canvas',
      'Create a new .canvas from from.graph {nodes:[{id,kind:text|note|link|group|shape,label,file?,url?,shape?,parent?}],edges:[{id,fromNode,toNode,label?}]} or from.mermaid (a flowchart string), never both. Uses automatic layered dagre layout and fitted labels. Shape is an Advanced Canvas shape on a standard text node; never invent node types. Title is stored as metadata.frontmatter.title. Refuses an existing file. Own Ask mode like other writes.',
      z
        .object({
          path,
          title: z.string().default('Diagram'),
          from: z.union([
            z.object({ graph: graphInputSchema }).strict(),
            z.object({ mermaid: z.string().min(1) }).strict(),
          ]),
        })
        .strict(),
      async (params, signal, ctx) => {
        const key = canvasPath(params.path)
        guardChatWrite(key)
        const graph = await createCanvasGraph(
          params.from,
          params.title,
          bundledMermaid,
          hostMetrics()
        )
        signal?.throwIfAborted()
        const file = await new ObsidianCanvasStore(
          GlobalStore.getInstance().app,
          appOf(ctx)
        ).create(key, graph, signal)
        scopeOf(ctx).grantCreatedFile(file)
        return {
          ...answer({
            path: key,
            revision: (await new ObsidianCanvasStore(GlobalStore.getInstance().app).snapshot(key))
              .revision,
            nodes: graph.nodes.length,
            edges: graph.edges.length,
            warnings: lintCanvas(graph),
          }),
          details: { path: key, diff: { old: '', new: serializeCanvas(graph) } },
        }
      }
    ),
    definition(
      'canvas_edit',
      'Edit canvas',
      'Pass revision from canvas_read or the last successful write; stale file/native/Abele session state is refused before any agent change; pending human drafts remain unsaved and block writes. Apply a single validated atomic batch by id: add_node {node:{id,kind,label,...}}, update {id,patch}, move {ids,dx,dy} (cards, free lines and ink; group descendants/owned ink move once), scale {ids,x,y,factor} (positive factor about world x/y), add_line {line:{version:1,id,from:{x,y},to:{x,y},fromEnd?:none|arrow,toEnd?:none|arrow,label?,color?}}, add_ink {stroke:{version:1,id,tool:pen|marker,color?,size?,points:[x,y,pressure,...],frame?:{width,height}},node?:id} (colour defaults to the host theme and size to human medium width: pen 2.4, marker 14; node-local points and authoring frame when attached, world points without a frame when free), update_ink {id,patch} (points/tool/color/size/transform; not id/version/frame), attach_ink {id,node?:id} (omit node to detach, preserving visible outline), remove {id} (ink too), connect {edge:{id,fromNode,toNode,...}}, group {id,label?,ids}, ungroup {id}, collapse {id,collapsed}, style {id,styleAttributes}. Unknown ids report the op index and suggestions; no partial writes. New unpositioned nodes auto-layout. Styles/abele updates merge retained fields. Grouping accepts cards and ink; ungrouping promotes group-owned ink without changing its outline. Removing a group promotes its children; removing a node removes owned ink and incident edges. One shared Abele session or native Canvas undo item when open. Own Ask mode.' +
        ' Precise ops: fit {ids,width?} uses real text/Markdown rendering at the current/supplied width and replaces height; embedded media refused. align {ids,axis:left|right|top|bottom|center_x|center_y}; same_size {ids,dimension:width|height|both} copies the first card; distribute {ids,axis:horizontal|vertical,gap?} requires three cards; route {id,fromSide?,toSide?,method:direct|bezier|square|avoid,waypoints?:[{x,y}],labelPosition?:{x,y}|null}. labelPosition is an absolute world-space label baseline centre, not a route fraction; null restores the route midpoint. For free lines use update {id,patch:{labelPosition:{x,y}|null}}. Move only the label to a free point to resolve covered-edge-label in one edit. avoid computes bends around cards; rerun after moving them. Styling accepts only schema-listed shape/border/path/arrow; font, padding and radius follow host theme and shape, background uses color.' +
        recoveryHelp,
      z.union([
        z.object({ path, revision, ops: z.array(operationSchema).min(1) }).strict(),
        recoveryInputSchema,
      ]),
      async (params, signal, ctx) => {
        const key = scoped(params.path, ctx)
        guardChatWrite(key)
        if ('recovery' in params) return recoverProposal('canvas_edit', key, params, signal, ctx)
        // Tool arguments are JSON; approval queues can wrap retained patch fields in Vue proxies.
        const operations = JSON.parse(JSON.stringify(params.ops)) as typeof params.ops
        const fits = operations.some((op) => op.op === 'fit')
          ? await prepareFits(
              (await new ObsidianCanvasStore(GlobalStore.getInstance().app).snapshot(key)).graph,
              operations,
              key,
              ctx,
              signal
            )
          : undefined
        const result = await new ObsidianCanvasStore(
          GlobalStore.getInstance().app,
          appOf(ctx)
        ).change(
          key,
          params.revision,
          (graph) => planCanvasEdit(graph, operations, hostMetrics(), fits),
          signal,
          proposalOwner(ctx, 'canvas_edit')
        )
        return {
          ...answer({
            path: key,
            revision: result.revision,
            warnings: lintCanvas(result.after),
            ...(result.warning ? { storageWarning: result.warning } : {}),
          }),
          details: {
            path: key,
            diff: { old: serializeCanvas(result.before), new: serializeCanvas(result.after) },
          },
        }
      }
    ),
    definition(
      'canvas_layout',
      'Lay out canvas',
      'Pass revision from canvas_read or the last successful write; a changed version is refused and must be reread. Lay out the diagram automatically: layered (dagre), tree, radial, or grid; direction LR/RL/TB/BT. scope is a group id; keep pins ids (a kept group pins its whole subtree). Nested groups are laid out one level at a time. Other extension data survives. Own Ask mode, one Abele session or native undo item; pending drafts block writes. Review warnings then inspect a region or node with look_at_canvas.' +
        recoveryHelp,
      z.union([layoutOptionsSchema.extend({ path, revision }), recoveryInputSchema]),
      async (params, signal, ctx) => {
        const key = scoped(params.path, ctx)
        guardChatWrite(key)
        if ('recovery' in params) return recoverProposal('canvas_layout', key, params, signal, ctx)
        const { path: _path, revision: _revision, ...options } = params
        const result = await new ObsidianCanvasStore(
          GlobalStore.getInstance().app,
          appOf(ctx)
        ).change(
          key,
          params.revision,
          (graph) => planCanvasLayout(graph, options, hostMetrics()),
          signal,
          proposalOwner(ctx, 'canvas_layout')
        )
        return {
          ...answer({
            path: key,
            revision: result.revision,
            warnings: lintCanvas(result.after),
            ...(result.warning ? { storageWarning: result.warning } : {}),
          }),
          details: {
            path: key,
            diff: { old: serializeCanvas(result.before), new: serializeCanvas(result.after) },
          },
        }
      }
    ),
    definition(
      'canvas_steps',
      'Define canvas walkthrough',
      'Define an ordered explanation under abele.steps, by stable step and diagram ids. Pass the revision from canvas_read. Atomic ops: replace {steps}, upsert {step,before?:stepId|null}, remove {id}, move {id,before:stepId|null}. Each step has {id,reveal:ids[],say:string,highlight?:ids[],focus?:diagramId|{x,y,width,height}}. Reveal is cumulative; a group reveals its descendants, connections appear when both endpoints are visible. Free lines/ink may be revealed, highlighted and focused by id; attached ink follows its owner visibility even when referenced explicitly. Highlight never reveals hidden content. before=null appends; upsert without before updates in place. Abele session or native Canvas undo is one batch; pending drafts block writes. Own Ask mode; scope and write guards apply. Aim for at most seven new cards per step; inspect with look_at_canvas(step=1-based number).' +
        recoveryHelp,
      z.union([
        z.object({ path, revision, ops: z.array(stepOperationSchema).min(1) }).strict(),
        recoveryInputSchema,
      ]),
      async (params, signal, ctx) => {
        const key = scoped(params.path, ctx)
        guardChatWrite(key)
        if ('recovery' in params) return recoverProposal('canvas_steps', key, params, signal, ctx)
        const operations = structuredClone(params.ops)
        const result = await new ObsidianCanvasStore(
          GlobalStore.getInstance().app,
          appOf(ctx)
        ).change(
          key,
          params.revision,
          (graph) => editCanvasSteps(graph, operations),
          signal,
          proposalOwner(ctx, 'canvas_steps')
        )
        return {
          ...answer({
            path: key,
            revision: result.revision,
            steps: result.after.abele?.steps,
            warnings: lintCanvas(result.after),
            ...(result.warning ? { storageWarning: result.warning } : {}),
          }),
          details: {
            path: key,
            diff: { old: serializeCanvas(result.before), new: serializeCanvas(result.after) },
          },
        }
      }
    ),
    definition(
      'canvas_export',
      'Export whole canvas',
      'Export a captured complete canvas revision to a new PNG, raster-backed SVG, or single-page raster PDF. Independent of camera and walkthrough step. Local note and image assets are read only within scope; missing or oversized assets produce warnings. maxSide defaults 4096 (64–4096). Output is an exact new vault-relative attachment path with matching extension; existing files are never overwritten. Does not save drafts or change the source. Own Ask permission authorizes creating this output; success adds it to chat scope. Returns captured revision, bounds, dimensions and warnings. SVG contains PNG pixels, not editable vectors; PDF contains a JPEG image, not selectable text.',
      z
        .object({
          path,
          output: z.string(),
          format: z.enum(['png', 'svg', 'pdf']),
          maxSide: z.number().int().min(64).max(4096).default(4096),
        })
        .strict(),
      async (params, signal, ctx) => {
        const key = scoped(params.path, ctx),
          output = exportPath(params.output, params.format)
        guardChatWrite(output)
        const result = await exportCanvas(
          appOf(ctx),
          {
            ...params,
            path: key,
            output,
            inScope: (path) => scopeOf(ctx).isInScope(path),
            signal,
          },
          GlobalStore.getInstance().app
        )
        scopeOf(ctx).grantCreatedFile(result.file)
        const { file, ...details } = result
        return {
          ...answer({ path: file.path, source: key, ...details }),
          details: { path: file.path },
        }
      }
    ),
    definition(
      'look_at_canvas',
      'Look at canvas',
      'See a diagram as a PNG, all of it, a one-based step with its camera/highlights/narration, or a crop by node id or region {x,y,width,height}. maxSide defaults 2048 (64–4096). Comes with deterministic overlap, covered-edge-label, overlapping-edge-labels, edge-crossing, text/image clipping, isolation, missing-step-id and crowded-step warnings. Paints local note text and images only when in scope, using the host theme. Remote images are not fetched. A large diagram is unreadable as one picture: inspect node/region crops and fix lint first. Read-only, own On mode.',
      z
        .object({
          path,
          region: region.optional(),
          node: z.string().optional(),
          step: z.number().int().positive().optional(),
          maxSide: z.number().min(64).max(4096).default(2048),
          regions: z
            .array(z.union([region, z.object({ node: z.string().min(1) }).strict()]))
            .min(1)
            .max(12)
            .optional()
            .describe(
              'Batch crops from this canvas only; mutually exclusive with region/node/step'
            ),
        })
        .strict(),
      async (params, signal, ctx) => {
        const key = scoped(params.path, ctx),
          app = GlobalStore.getInstance().app
        const graph = await new ObsidianCanvasStore(app).read(key)
        if (params.regions) {
          if (params.region || params.node || params.step)
            throw new Error('regions cannot be combined with region, node or step')
          const shots = [],
            content: UserContentPart[] = []
          for (const crop of params.regions) {
            signal?.throwIfAborted()
            const options = 'node' in crop ? { node: crop.node } : { region: crop }
            const picture = await canvasPicture(
              app,
              graph,
              key,
              { ...options, maxSide: params.maxSide },
              (p) => scopeOf(ctx).isInScope(p),
              signal
            )
            shots.push({
              region: picture.region,
              width: picture.canvas.width,
              height: picture.canvas.height,
              visible: picture.visible,
              warnings: picture.warnings,
            })
            content.push(
              { type: 'text', text: `[Canvas crop ${shots.length}: ${JSON.stringify(crop)}]` },
              { type: 'image_url', image_url: { url: picture.canvas.toDataURL('image/png') } }
            )
          }
          return {
            ...answer({ path: key, shots }),
            injectMessages: [{ role: 'user', timestamp: Date.now(), content }],
          }
        }
        const picture = await canvasPicture(
          app,
          graph,
          key,
          params,
          (path) => scopeOf(ctx).isInScope(path),
          signal
        )
        return {
          ...answer({
            path: key,
            region: picture.region,
            width: picture.canvas.width,
            height: picture.canvas.height,
            visible: picture.visible,
            say: picture.say,
            warnings: picture.warnings,
          }),
          injectMessages: [
            {
              role: 'user',
              timestamp: Date.now(),
              content: [
                { type: 'text', text: `[Canvas: ${key}]` },
                { type: 'image_url', image_url: { url: picture.canvas.toDataURL('image/png') } },
              ],
            },
          ],
        }
      }
    ),
    createImportExcalidrawTool(),
  ]
}
