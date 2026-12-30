import { z } from 'zod'

const prefix = 'abele-node-code:'
const address = z
  .strictObject({
    scope: z.tuple([z.string().min(1).max(128), z.literal('host')]),
    path: z.string().regex(/^(?:\/|[a-z]:[/\\]|\\\\)[^\0]*$/i),
    line: z.int().positive().optional(),
    endLine: z.int().positive().optional(),
  })
  .refine(({ line, endLine }) => endLine === undefined || (line !== undefined && endLine >= line))

interface HostDestination {
  node: string
  path: string
  line?: number
  endLine?: number
}

export function hostCodeLink({ node, ...destination }: HostDestination): string {
  const data = address.parse({ scope: [node, 'host'], ...destination })
  return prefix + encodeURIComponent(JSON.stringify(data))
}

export function resolveHostCodeLink(resource: string): HostDestination | undefined {
  if (!resource.startsWith(prefix)) return
  try {
    const parsed = address.safeParse(JSON.parse(decodeURIComponent(resource.slice(prefix.length))))
    if (!parsed.success) return
    const { scope, ...destination } = parsed.data
    return { node: scope[0], ...destination }
  } catch {
    return
  }
}
