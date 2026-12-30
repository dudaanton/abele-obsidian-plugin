import { requireNodeActionPermission } from '../nodeActionPermissions'
import { requireGrantFreeDelegation } from '@/node/delegationCapability'
import { requireDelegationScope, scopedPlainCommandRoot } from './node/delegationScope'
import { nodeScopeEntries } from '../nodeScope'
import { t } from '@/i18n'
import { agentText } from '@/i18n/streamBText'
import { z } from 'zod'
import type { AgentTool } from '../client'
import type { ChatSession } from '../ChatSession'
import { NodeService } from '@/node/NodeService'
import { resolveManagerTargets } from '@/node/managerTargets'
import { nodeMutationKey } from './node/mutations'
import { commandJustification } from '@/node/commandJustification'
import { managerCapability } from '@/node/NodeManagerController'
import { waitNodeCommand } from '@/node/waitNodeCommand'
import { terminalText } from '../toolLine'
import { createFolderRunOutput } from '@/node/folderRunOutput'
import { followFolderRun } from '@/node/followFolderRun'
import { supportsCapability } from './node/nodePath'
import { vaultBackgroundCommands } from '@/automations/VaultBackgroundCommands'

import { backgroundPolicy } from './backgroundPolicy'

const id = z.string().min(1).max(128)
const targets = z.looseObject({ node: id, session_id: id.optional(), operation_id: id.optional() })
export const NODE_COMMAND_TOOLS = [
  'node_command_run',
  'node_command_status',
  'node_command_cancel',
  'node_git_integrate',
]
export function createNodeManagerTools(owner?: ChatSession): AgentTool[] {
  return NODE_COMMAND_TOOLS.map((name) => ({
    name,
    label: t(
      name === 'node_command_run'
        ? 'settings.metadata.nodeManagerRun'
        : name === 'node_command_status'
          ? 'settings.metadata.nodeManagerStatus'
          : name === 'node_command_cancel'
            ? 'settings.metadata.nodeManagerCancel'
            : 'settings.metadata.nodeManagerIntegrate'
    ),
    category: 'Nodes',
    description:
      name === 'node_command_run'
        ? 'Run argv (literal arguments) OR command in an accessible project_id, worktree_id or delegation workspace_id. Ordinary chats need no provider session, delegation or terminal binding. With one scoped folder it may be inferred; otherwise choose an explicit target. A specific worktree takes precedence over project_id. Requires node 0.4.47+ with command_context_v1. Required justification: one short sentence in the chat language explaining what you want to do and why (max 200 characters). Command text and each argv item are limited to 32768 characters; split longer commands, and use node_edit for file changes rather than embedding whole files. Optional cwd, timeout_ms and output_bytes (1024–16384 per stream). The owner mode controls execution: Ask waits for the owner to allow or deny the exact approval and executes nothing before Allow; bypass runs without a card. Never supply or change permission_mode. Owner answers in chat; never answer prompts yourself. Pass background: {} to return a task ID for completion wakes, or background: {wake: "output", contains: "literal", stream: "stdout"} for matching output and completion. Use manage_background_tasks to read its untrusted output. Without background this tool waits for approval and command completion, returning the final exit code and bounded output. After ten minutes of execution it returns wait_expired with the still-running receipt; use node_command_status to wait/read that same run, never start a replacement. A receipt is not execution success. Preserve exact body and operation_id after uncertainty; poll node_command_status with the receipt session_id (context journal, not a provider session) and run_id for exit_code, stdout/stderr and truncation flags. Use node_git_status, node_git_diff and node_git_log for read-only Git inspection.'
        : name === 'node_git_integrate'
          ? 'Integrate source_worktree_id (or source_workspace_id from delegation) into worktree_id (or workspace_id) using integration_context_v1 when advertised, otherwise the legacy exact approval. No provider session is required on context-capable nodes. Supply target_branch, source_branch and full expected_target_head/expected_source_head from fresh status reads. rebase defaults false (fast-forward only); true rebases the developer in its own worktree first. Ask mode creates an exact owner approval; without-asking mode must not show an approval card on nodes that support it. Poll node_command_status. After successful integration, report the retained developer worktree and offer removal; never remove it without the owner. Show conflicting_files and outcome_unknown plainly; inspect both heads before a new attempt, never retry blindly. Older nodes retain existing git tools; do not emulate integration with a shell command or create unmanaged worktrees through commands.'
          : name === 'node_command_status'
            ? 'Read the current/final status of this parent chat’s command or integration using session_id and run_id. Read-only; no owner approval. Returns bounded output, exit code, truncation flags and conflicts.'
            : 'Cancel this parent chat’s pending or running command using session_id, run_id and stable operation_id. An already running integration refuses cancellation; inspect its status.',
    parameters: {
      type: 'object',
      properties: {
        ...Object.fromEntries(
          [
            'node',
            'session_id',
            'operation_id',
            'run_id',
            'project_id',
            'worktree_id',
            'workspace_id',
            'source_workspace_id',
            'source_worktree_id',
            'command',
            'cwd',
            'target_branch',
            'source_branch',
            'expected_target_head',
            'expected_source_head',
          ].map((key) => [key, { type: 'string' }])
        ),
        argv: { type: 'array', items: { type: 'string' } },
        ...(name === 'node_command_run'
          ? {
              background: {
                type: 'object',
                description:
                  'Return after admission. An empty object wakes on completion. Output wakes on matching lines and completion.',
                properties: {
                  wake: { type: 'string', enum: ['completion', 'output'] },
                  contains: { type: 'string', maxLength: 256 },
                  stream: { type: 'string', enum: ['stdout', 'stderr', 'both'] },
                },
                additionalProperties: false,
              },
            }
          : {}),
        timeout_ms: { type: 'integer' },
        output_bytes: { type: 'integer' },
        rebase: { type: 'boolean' },
        justification: {
          type: 'string',
          minLength: 1,
          maxLength: 200,
          description:
            'One short sentence in the chat language explaining to the owner what you want to do and why. Display-only; the exact command remains authoritative.',
        },
      },
      required: [
        'node',
        ...(['node_command_status', 'node_command_cancel'].includes(name) ? ['session_id'] : []),
        ...(name === 'node_command_status'
          ? ['run_id']
          : name === 'node_command_cancel'
            ? ['operation_id', 'run_id']
            : name === 'node_git_integrate'
              ? [
                  'operation_id',
                  'target_branch',
                  'source_branch',
                  'expected_target_head',
                  'expected_source_head',
                ]
              : ['operation_id']),
        ...(['node_command_run', 'node_git_integrate'].includes(name) ? ['justification'] : []),
      ],
    },
    execute: async (_call, raw, signal, context) => {
      if (signal?.aborted) throw new Error('Manager call cancelled')
      const parent = context?.session ?? owner
      if (!parent) throw new Error('Manager tool requires an executing parent chat')
      const permission = () => requireNodeActionPermission(parent, name, context?.approved === true)
      permission()
      const parentId = await parent.ensureDelegationParentId()
      permission()
      const { node, operation_id, ...input } = targets.parse(raw)
      const background =
        input.background === undefined || name !== 'node_command_run'
          ? undefined
          : backgroundPolicy.parse(input.background)
      delete input.background
      let justification: string | undefined
      if (['node_command_run', 'node_git_integrate'].includes(name)) {
        justification = commandJustification.parse(input.justification)
        delete input.justification
      }
      const service = NodeService.getInstance()
      const matches = service.nodes.value.filter((n) => n.id === node || n.expectedNodeId === node)
      if (matches.length !== 1) throw new Error('Choose an explicit node registration')
      const connection = service.connection(matches[0].id)
      const nodeId = matches[0].expectedNodeId ?? matches[0].id
      if (
        nodeScopeEntries(parent).some((entry) => entry.kind === 'host' && entry.node_id === nodeId)
      )
        throw new Error('Registered-folder commands are unavailable with whole-computer access')
      if (
        !nodeScopeEntries(parent).some(
          (entry) => entry.node_id === nodeId && entry.access === 'run'
        )
      )
        requireDelegationScope(parent, nodeId)
      if (
        name === 'node_command_run' &&
        !input.project_id &&
        !input.worktree_id &&
        !input.workspace_id &&
        !input.session_id
      ) {
        const scoped = nodeScopeEntries(parent).filter(
          (e) => e.node_id === nodeId && e.access === 'run' && e.kind !== 'node'
        )
        if (scoped.length === 1) {
          const entry = scoped[0]
          if (entry.kind === 'target' && entry.target.kind === 'worktree')
            input.worktree_id = entry.target.worktree_id
          else if (entry.kind === 'target' && entry.target.kind === 'workspace')
            input.workspace_id = entry.target.workspace_id
          else if (entry.kind === 'project') input.project_id = entry.project_id
        }
      }
      await connection.connect()
      if (signal?.aborted) throw new Error('Manager call cancelled')
      const description = await connection.client.describe()
      const exactRepository = supportsCapability(description, 'repository_exact_file_v1')
      if (name === 'node_command_run' && !managerCapability(description, 'command_context_v1')) {
        try {
          return await connection.manager.refuse(
            parentId,
            input,
            nodeMutationKey(parentId, name, id.parse(operation_id), input),
            parent.permissionMode?.value === 'allow-all' ? 'bypass' : 'ask',
            justification!,
            new Error(agentText('node.manager.contextUpdate'))
          )
        } finally {
          await connection.refreshDelegations()
        }
      }
      if (name === 'node_git_integrate') requireGrantFreeDelegation(description)
      const method =
        name === 'node_command_run'
          ? 'command.v1.run'
          : name === 'node_git_integrate'
            ? 'git.v1.integrate'
            : 'command.v1.cancel'
      const modernIntegration =
        name === 'node_git_integrate' && managerCapability(description, 'integration_context_v1')
      const params = await resolveManagerTargets(
        connection.client,
        name === 'node_command_status' ? 'command.v1.status' : method,
        input,
        modernIntegration,
        exactRepository
      )
      const sessionId =
        name === 'node_command_run' || modernIntegration ? undefined : id.parse(params.session_id)
      const storedTarget =
        sessionId && name !== 'node_git_integrate'
          ? await connection.manager.targetFor(parentId, sessionId, id.parse(params.run_id))
          : undefined
      if (storedTarget) Object.assign(params, storedTarget)
      let backgroundWorkspace: string | undefined
      let backgroundResolvedProject: string | undefined
      const guards: (() => void)[] = [permission]
      const entries = nodeScopeEntries(parent).filter(
        (entry) => entry.node_id === nodeId && entry.access === 'run'
      )
      if (entries.some((entry) => entry.kind === 'node')) {
        guards.push(requireDelegationScope(parent, nodeId))
      } else {
        if (name !== 'node_command_run' && !modernIntegration && !storedTarget) {
          const session = await connection.client.getSession(sessionId!)
          const binding = await connection.client.nodePath.sessionWorktreeGet({
            session_id: sessionId!,
          })
          const workspace = session.workspace_id
            ? await connection.client.getWorkspace(session.workspace_id)
            : undefined
          guards.push(
            requireDelegationScope(
              parent,
              nodeId,
              workspace?.project_id ?? binding.project_id,
              session.workspace_id ?? undefined,
              binding.target.kind === 'worktree' ? binding.target.worktree_id : undefined
            )
          )
        }
        if (typeof params.project_id === 'string' && typeof params.worktree_id !== 'string') {
          const rootWorkspace = await scopedPlainCommandRoot(
            connection.client,
            parent,
            nodeId,
            params.project_id
          )
          backgroundWorkspace = rootWorkspace
          guards.push(requireDelegationScope(parent, nodeId, params.project_id, rootWorkspace))
        }
        for (const worktree of [params.worktree_id, params.source_worktree_id]) {
          if (typeof worktree !== 'string') continue
          // An exact chat grant already carries the owning project. Send that ID
          // directly; the node validates live identity and execution authority.
          const exact = entries.find(
            (entry) =>
              entry.kind === 'target' &&
              entry.target.kind === 'worktree' &&
              entry.target.worktree_id === worktree
          )
          if (exact && exact.kind === 'target') {
            if (worktree === params.worktree_id) backgroundResolvedProject = exact.project_id
            guards.push(
              requireDelegationScope(parent, nodeId, exact.project_id, undefined, worktree)
            )
            continue
          }
          let found = false
          for (const project of new Set(
            entries.flatMap((entry) => ('project_id' in entry ? [entry.project_id] : []))
          )) {
            if (exactRepository) {
              const row = await connection.client.repository
                .worktree({ project_id: project, worktree_id: worktree })
                .catch((error: unknown): undefined => {
                  if (
                    error &&
                    typeof error === 'object' &&
                    'code' in error &&
                    (error.code === 'not_found' || error.code === 'stale_resource')
                  )
                    return undefined
                  throw error
                })
              if (!row) continue
              if (row.project_id !== project || row.worktree_id !== worktree)
                throw new Error('Node worktree changed identity')
              if (worktree === params.worktree_id) backgroundResolvedProject = project
              guards.push(
                requireDelegationScope(
                  parent,
                  nodeId,
                  project,
                  row.workspace_id ?? undefined,
                  worktree
                )
              )
              found = true
              break
            }
            let cursor: string | undefined
            do {
              const page = await connection.client.repository.worktrees({
                project_id: project,
                cursor,
                limit: 256,
              })
              const row = page.entries.find((row) => row.worktree_id === worktree)
              if (row) {
                if (worktree === params.worktree_id) backgroundResolvedProject = project
                guards.push(
                  requireDelegationScope(
                    parent,
                    nodeId,
                    project,
                    row.workspace_id ?? undefined,
                    worktree
                  )
                )
                found = true
                break
              }
              if (!page.cursor || page.cursor === cursor) break
              cursor = page.cursor
            } while (!found)
            if (found) break
          }
          if (!found)
            throw new Error(
              'worktree_not_found: This worktree was not found in the accessible projects. Use worktree_id from status, or pass the delegation workspace_id.'
            )
        }
      }
      const backgroundWorktree =
        typeof params.worktree_id === 'string' ? params.worktree_id : undefined
      const backgroundProject =
        typeof params.project_id === 'string' ? params.project_id : backgroundResolvedProject
      const guard = () => {
        if (signal?.aborted) throw new Error('Manager call cancelled')
        guards.forEach((check) => check())
      }
      guard()
      let value: unknown
      if (name === 'node_command_status')
        value = await connection.manager.status(parentId, sessionId!, id.parse(params.run_id))
      else if (name === 'node_command_run' || modernIntegration) {
        if (!operation_id) throw new Error('A stable operation_id is required')
        const mode = parent.permissionMode?.value === 'allow-all' ? 'bypass' : 'ask'
        const operation = nodeMutationKey(
          parentId,
          name,
          operation_id,
          background ? { ...params, background, node: nodeId } : params
        )
        parent.recordNodeCommandOperation(_call, operation)
        try {
          const branchAnchor = parent.branchLeafId ?? undefined
          const admissionGuard = () => {
            guard()
            if (background && !parent.ownsBackgroundBranch(branchAnchor))
              throw new Error(agentText('node.manager.permissionChanged'))
            if (mode === 'bypass' && parent.permissionMode?.value !== 'allow-all')
              throw new Error(agentText('node.manager.permissionChanged'))
          }
          if (background) {
            if (parent.isAutomaticTurn) throw new Error('Background launches require a human turn')
            const file = parent.currentChatFile.value
            if (!file) throw new Error('Background commands require a saved chat')
            await parent.saveForRelease()
            admissionGuard()
            if (parent.currentChatFile.value !== file || parent.delegationParentId !== parentId)
              throw new Error(agentText('node.manager.permissionChanged'))
            const registry = vaultBackgroundCommands()
            const descriptor = {
              node: matches[0].id,
              nodeIdentity: nodeId,
              path: file.path,
              stream: '',
              branchAnchor,
              title: justification,
              commandLine:
                typeof params.command === 'string'
                  ? params.command
                  : Array.isArray(params.argv)
                    ? (params.argv as string[])
                        .map((arg) =>
                          /^[\w@%+=:,./-]+$/.test(arg)
                            ? arg
                            : "'" + arg.replaceAll("'", "'\\''") + "'"
                        )
                        .join(' ')
                    : undefined,
              nodeLabel: matches[0].label,
              worktree: backgroundWorktree,
              workspace: backgroundWorkspace,
              project: backgroundProject,
            }
            await registry.registerCommand(operation, parentId, background, descriptor, 0)
            const stopAdmission = () => {
              void registry
                .stopCommand(parentId, operation)
                .catch((error) =>
                  console.error('[Abele] Could not save background command cancellation', error)
                )
            }
            signal?.addEventListener('abort', stopAdmission, { once: true })
            const run = await connection.manager
              .command(
                parentId,
                params,
                operation,
                undefined,
                mode,
                justification!,
                admissionGuard,
                async (stream) => {
                  const baseline = await connection.client.head(stream)
                  admissionGuard()
                  await registry.registerCommand(
                    operation,
                    parentId,
                    background,
                    { ...descriptor, path: file.path, stream },
                    baseline
                  )
                  if (signal?.aborted) await registry.stopCommand(parentId, operation)
                },
                background
              )
              .finally(() => signal?.removeEventListener('abort', stopAdmission))
            if (signal?.aborted) {
              await registry.stopCommand(parentId, operation)
              throw new Error('Manager call cancelled')
            }
            await connection.refreshDelegations()
            return {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    task_id: operation,
                    owner: parentId,
                    source: 'node_command',
                    state: run.state,
                    wake: background,
                    next_after: 0,
                  }),
                },
              ],
            }
          }
          value = await connection.manager[modernIntegration ? 'integration' : 'command'](
            parentId,
            params,
            operation,
            operation_id,
            mode,
            justification!,
            admissionGuard
          )
        } catch (error) {
          await connection
            .refreshDelegations()
            .catch((refreshError) =>
              console.debug('[Abele node] refused command card awaits refresh', refreshError)
            )
          throw error
        }
      } else {
        if (!operation_id) throw new Error('A stable operation_id is required')
        const operation = nodeMutationKey(parentId, name, operation_id, params)
        if (name === 'node_git_integrate') parent.recordNodeCommandOperation(_call, operation)
        value = await connection.manager.mutate(
          parentId,
          name === 'node_git_integrate' ? 'git.v1.integrate' : 'command.v1.cancel',
          name === 'node_command_cancel'
            ? { session_id: sessionId, run_id: params.run_id }
            : params,
          operation,
          operation_id,
          justification
        )
      }
      if (name === 'node_command_run') {
        const receipt = z
          .looseObject({ session_id: id, run_id: id, state: z.string(), context_id: id.optional() })
          .parse(value)
        const commandContext = receipt.context_id
        const eventWaiter =
          commandContext &&
          typeof connection.client.waitForCommand === 'function' &&
          exactRepository
            ? async (run: typeof receipt, waitSignal: AbortSignal) => {
                const pending = connection.client.waitForCommand(
                  {
                    context_id: commandContext,
                    parent_chat_id: parentId,
                    run_id: run.run_id,
                  },
                  { signal: waitSignal }
                )
                const progress = context?.onNodeCommandProgress
                if (!progress || !connection.client.hostDescription) return pending
                return followFolderRun(
                  pending,
                  connection.client.host,
                  parentId,
                  run.run_id,
                  () => {
                    waitSignal.throwIfAborted()
                    guard()
                  },
                  (output, stop) => {
                    orderedOutput = output
                    progress(terminalText(output), stop)
                  }
                )
              }
            : undefined
        const readOrdered =
          connection.client.hostDescription && context?.onNodeCommandProgress
            ? createFolderRunOutput(receipt.run_id, (cursor) =>
                connection.client.host.call('host.v1.status', {
                  chat_id: parentId,
                  run_id: receipt.run_id,
                  cursor,
                })
              )
            : undefined
        let orderedOutput: string | undefined
        const cancel = async (run: typeof receipt) => {
          await connection.connect()
          await connection.manager.mutate(
            parentId,
            'command.v1.cancel',
            { session_id: run.session_id, run_id: run.run_id },
            `stop-${crypto.randomUUID()}`
          )
        }
        value = await waitNodeCommand(receipt, {
          schedule: (callback, milliseconds) => {
            const timer = window.setTimeout(callback, milliseconds)
            return () => window.clearTimeout(timer)
          },
          signal,
          guard,
          waitTerminal: eventWaiter,
          onProgress(run) {
            const output = terminalText(
              orderedOutput ??
                [run.stdout, run.stderr]
                  .filter((part) => typeof part === 'string')
                  .join('\n')
                  .slice(-16_384)
            )
            context?.onNodeCommandProgress?.(
              output,
              run.state === 'running' ? () => cancel(run) : undefined
            )
          },
          read: async (run) => {
            await connection.connect()
            guard()
            const status = await connection.manager.status(parentId, run.session_id, run.run_id)
            if (readOrdered && status.state !== 'pending_approval') {
              try {
                orderedOutput = await readOrdered()
              } catch (error) {
                const code =
                  error && typeof error === 'object' && 'code' in error ? error.code : undefined
                if (code !== 'not_found' && code !== 'unsupported_method') throw error
              }
              guard()
            }
            await connection.refreshDelegations()
            return status
          },
          cancel,
        })
      }
      if (
        modernIntegration &&
        connection.client.hostDescription &&
        context?.onNodeCommandProgress
      ) {
        const progress = context.onNodeCommandProgress
        const receipt = z
          .looseObject({ session_id: id, run_id: id, state: z.string() })
          .parse(value)
        if (receipt.state === 'pending_approval' || receipt.state === 'running') {
          const pending = waitNodeCommand(receipt, {
            schedule: (callback, milliseconds) => {
              const timer = window.setTimeout(callback, milliseconds)
              return () => window.clearTimeout(timer)
            },
            guard,
            signal,
            read: (run) => connection.manager.status(parentId, run.session_id, run.run_id),
            cancel: (run) =>
              connection.client.host.call('host.v1.cancel', {
                chat_id: parentId,
                run_id: run.run_id,
              }),
          })
          value = await followFolderRun(
            pending,
            connection.client.host,
            parentId,
            receipt.run_id,
            guard,
            (output, stop) => progress(terminalText(output), stop)
          )
        }
      }
      guard()
      await connection.refreshDelegations()
      const completed = value as { method?: string; state?: string; run_id?: string }
      const cleanup =
        completed.method === 'git.v1.integrate' && completed.state === 'applied' && completed.run_id
          ? await connection.manager.cleanupFor(parentId, completed.run_id)
          : undefined
      guard()
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(cleanup ? { ...completed, worktree_cleanup: cleanup } : value),
          },
        ],
      }
    },
  }))
}
