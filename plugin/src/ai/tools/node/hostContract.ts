import { z } from 'zod'
import type { ToolDefinition } from '../../client'

const id = z.string().min(1).max(128)
const path = z
  .string()
  .min(1)
  .regex(/^[^\0]+$/)
const node = { node: id.optional() }
const location = { ...node, cwd: path.optional() }
const cursor = z.string().min(1).optional()
const integer = z.int().nonnegative()

export const hostToolSchemas = {
  ls: z.strictObject({ ...location, path: path.optional(), cursor }),
  read: z.strictObject({
    ...location,
    path,
    offset: z.int().min(1).optional(),
    limit: z.int().min(1).max(2000).optional(),
  }),
  search: z.strictObject({
    ...location,
    query: path,
    path: path.optional(),
    glob: path.optional(),
    case_sensitive: z.boolean().optional(),
    include_ignored: z.boolean().optional(),
    cursor,
  }),
  write: z.strictObject({
    ...location,
    path,
    text: z.string(),
    if_version: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .nullable()
      .optional(),
  }),
  edit: z.strictObject({
    ...location,
    path,
    old_text: z.string().min(1).max(65536),
    new_text: z.string().max(65536),
  }),
  run: z.strictObject({
    ...location,
    command: z.string().min(1).max(32768),
    justification: z.string().min(1).max(200).optional(),
    background: z.boolean().optional(),
    timeout_ms: z.int().min(1).max(86400000).optional(),
  }),
  status: z.strictObject({
    ...node,
    run_id: id,
    cursor: integer.optional(),
    wait_ms: integer.max(25000).optional(),
  }),
  cancel: z.strictObject({ ...node, run_id: id }),
}

export type HostToolOperation = keyof typeof hostToolSchemas
const offers = {
  ls: ['ls', 'List a directory, including hidden entries.'],
  read: ['read', 'Read text by line. Default offset 1 and limit 2000.'],
  search: ['search', 'Find literal text. Case sensitive by default.'],
  write: [
    'write',
    'Overwrite a text file with if_version from the read result. Pass if_version: null to create a new file exclusively.',
  ],
  edit: ['edit', 'Replace exactly one occurrence of old_text.'],
  run: [
    'command_run',
    'Run a shell command. Give a short justification. Default timeout 600000 ms.',
  ],
  status: ['command_status', 'Read command output from a cursor, optionally waiting.'],
  cancel: ['command_cancel', 'Stop a running command.'],
} satisfies Record<HostToolOperation, [string, string]>

export function hostToolDefinitions(mixed: boolean): ToolDefinition[] {
  return (Object.keys(offers) as HostToolOperation[]).map((operation) => {
    const [suffix, description] = offers[operation]
    const schema = hostToolSchemas[operation]
    const { $schema: _schema, ...parameters } = z.toJSONSchema(
      mixed ? schema.extend({ node: id }) : schema,
      { io: 'input' }
    )
    return { name: `${mixed ? 'host' : 'node'}_${suffix}`, description, parameters }
  })
}
