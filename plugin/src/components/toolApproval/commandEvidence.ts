import type { Prompt } from '@abele/node-client'
import { t } from '@/i18n'
import { commandText } from '@/ai/toolLine'
import { commandLine } from '@/node/commandPresentation'

export const promptString = (value: unknown): string => (typeof value === 'string' ? value : '')
// Keep JSON reversible while exposing characters that can reorder or conceal evidence.
export const visibleJson = (value: unknown, indent?: number): string =>
  (JSON.stringify(value, null, indent) ?? '').replace(
    /[\p{Cf}\p{Default_Ignorable_Code_Point}\u2028\u2029\u007f-\u009f]/gu,
    (char) =>
      char
        .split('')
        .map((part) => {
          return `\\u${part.charCodeAt(0).toString(16).padStart(4, '0')}`
        })
        .join('')
  )
export const visibleText = (value: string): string =>
  value.replace(/[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u2028\u2029]/gu, (char) =>
    visibleJson(char).slice(1, -1)
  )

/** The command or integration a node asks about, with the exact request kept as evidence. */
export function describeManagerApproval(prompt: Prompt | undefined) {
  const input = prompt?.input
  if (input && prompt?.tool_name === 'codex.command') {
    return {
      command: visibleText(commandText(input) ?? ''),
      argv: undefined as string[] | undefined,
      folder: visibleText(promptString(input.cwd)),
      reason: visibleText(promptString(input.reason)),
      facts: [
        {
          key: 'cwd',
          label: t('node.manager.folder'),
          value: visibleText(promptString(input.cwd)),
        },
      ],
      evidence: visibleJson(
        {
          session_id: prompt?.session_id,
          run_id: prompt?.run_id,
          action_digest: prompt?.action_digest,
          input,
        },
        2
      ),
    }
  }
  if (input?.context_id && input.method !== 'git.v1.integrate') {
    return {
      command: promptString(input.command),
      argv: Array.isArray(input.argv)
        ? input.argv.filter((v): v is string => typeof v === 'string')
        : undefined,
      folder: visibleText(promptString(input.cwd)),
      reason: '',
      facts: [
        {
          key: 'cwd',
          label: t('node.manager.folder'),
          value: visibleText(promptString(input.cwd)),
        },
      ],
      evidence: visibleJson(
        {
          session_id: prompt?.session_id,
          run_id: prompt?.run_id,
          action_digest: prompt?.action_digest,
          input,
        },
        2
      ),
    }
  }
  if (!input || !['command.v1.run', 'git.v1.integrate'].includes(promptString(input.method)))
    return undefined
  const params = input.params as Record<string, unknown> | undefined
  if (!params) return undefined
  const rows: { name: string; value: string }[] = []
  const add = (name: string, value: string) => {
    const visible = visibleText(value)
    rows.push({ name, value: visible })
  }
  if (input.method === 'command.v1.run') {
    rows.push({
      name: t('node.manager.command'),
      value: Array.isArray(params.argv)
        ? // Every argument stays on the card; hidden and line-separating characters are spelled out.
          commandLine(
            params.argv.map((arg) => (typeof arg === 'string' ? arg : JSON.stringify(arg)))
          ).replace(/[\u2028\u2029]/g, (char) => `\\u${char.charCodeAt(0).toString(16)}`)
        : visibleText(promptString(params.command)),
    })
  } else {
    add(
      t('node.manager.branches'),
      params.rebase
        ? t('streamB.rebaseOnto.708b25', {
            v0: promptString(params.source_branch),
            v1: promptString(params.target_branch),
          })
        : `${promptString(params.source_branch)} → ${promptString(params.target_branch)}`
    )
    for (const [key, label] of [
      ['expected_source_head', 'node.manager.sourceHead'],
      ['expected_target_head', 'node.manager.targetHead'],
    ] as const)
      add(t(label), promptString(params[key]))
  }
  for (const [key, label] of [
    ['project_id', 'streamB.project.985959'],
    ['worktree_id', 'streamB.worktree.c893ba'],
    ['source_worktree_id', 'node.manager.sourceWorktree'],
  ] as const)
    if (typeof params[key] === 'string') add(t(label), params[key])
  add(t('node.manager.session'), prompt?.session_id ?? '')
  if (typeof params.session_id === 'string' && params.session_id !== prompt?.session_id)
    add(t('node.manager.session'), params.session_id)
  if (typeof input.cwd === 'string') add(t('node.manager.folder'), input.cwd)
  return {
    reason: '',
    argv: undefined as string[] | undefined,
    folder: visibleText(promptString(input.cwd)),
    command: rows[0]?.value ?? '',
    facts: rows
      .slice(1)
      .map((row, index) => ({ key: String(index), label: row.name, value: row.value })),
    evidence: visibleJson(
      {
        session_id: prompt?.session_id,
        run_id: prompt?.run_id,
        action_digest: prompt?.action_digest,
        input,
      },
      2
    ),
  }
}

/** The branches a node asks to integrate and the commits it saw them at. */
export function describeIntegration(prompt: Prompt | undefined) {
  const input = prompt?.input
  if (input?.method !== 'git.v1.integrate') return undefined
  const args = input.params as Record<string, unknown>
  if (!args) return undefined
  return {
    source: visibleText(promptString(args.source_branch)),
    target: visibleText(promptString(args.target_branch)),
    sourceHead: visibleText(promptString(args.expected_source_head)).slice(0, 7),
    targetHead: visibleText(promptString(args.expected_target_head)).slice(0, 7),
    rebase: args.rebase === true,
  }
}
