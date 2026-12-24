import { isNodeDelegateInstruction, NODE_REPOSITORY_READ_TOOLS } from './nodeAccess'
import { NODE_AGENT_TOOL_NAMES, NODE_EDIT_TOOLS, NODE_FILE_OPERATIONS } from './tools/node/agent'
import { isDownloadTool, savedKeyApproval } from './tools/secretUtils'
import { REPLY_REVISION_TOOL } from './tools/ReplyRevisionTool'
import { isSectionToolName } from './toolSections'
import { READ_RESULT } from './resultStore'
import { ANSWER_FORM_TOOL } from './scriptAnswers'
import {
  BOOK_READ_TOOLS,
  DECK_WRITE_TOOLS,
  EDIT_SELECTION_TOOL,
  NODE_ACTION_TOOLS,
  WRITE_TOOLS,
  type PermissionMode,
  type ToolMode,
} from './types'

export interface OrdinaryToolPolicy {
  interactive?: boolean
  permissionMode: PermissionMode
  toolModes: Record<string, ToolMode>
  getToolMode(name: string): ToolMode
  outOfScopePath(name: string, args?: Record<string, unknown>): string | null
  bookAnchored: boolean
  skillNeedsApproval(name: unknown): boolean
}

/** Core reads remain available when no feature-tool mode was saved. Scope still applies. */
export const ORDINARY_READ_TOOLS = [
  'read',
  READ_RESULT,
  'ls',
  'find',
  'workspace',
  'skill',
  'query_docs',
  'list_templates',
]
export const ORDINARY_SCOPED_TOOLS = [
  'read',
  'edit',
  'replace',
  'write',
  'rm',
  'mv',
  'cp',
  'read_image',
  'look_at_drawing',
  'deck_read',
  'deck_edit',
  'deck_check',
  'present',
  'canvas_read',
  'canvas_edit',
  'canvas_layout',
  'canvas_steps',
  'canvas_export',
  'look_at_canvas',
  'ls',
  'find',
]

export function ordinaryNeedsApproval(
  policy: OrdinaryToolPolicy,
  toolName: string,
  args?: Record<string, unknown>,
  permissionKey?: string
): boolean {
  if (isNodeDelegateInstruction(toolName)) return ordinaryNeedsApproval(policy, 'delegate')
  if (toolName === 'node_git_commit' || toolName === 'node_worktree_remove')
    return policy.permissionMode !== 'allow-all'
  // The node asks once with the resolved folder and exact command before execution.
  if (toolName === 'node_command_run' || toolName === 'node_git_integrate') return false
  if (toolName === 'manage_background_tasks' && args?.action === 'start_listener') return true
  if (toolName === 'manage_background_tasks')
    return (
      policy.permissionMode !== 'allow-all' && (args?.action === 'watch' || args?.action === 'stop')
    )
  if (NODE_ACTION_TOOLS.includes(toolName))
    return (
      policy.permissionMode !== 'allow-all' &&
      !['node_delegations', 'node_delegation_status', 'node_command_status'].includes(toolName)
    )
  if (toolName === 'http_send') return policy.permissionMode !== 'allow-all'
  if (
    [
      'http_request_save',
      'http_import',
      'trace_point_add',
      'trace_point_remove',
      'trace_note',
    ].includes(toolName)
  )
    return !['allow-edit', 'allow-all'].includes(policy.permissionMode)
  if (toolName.startsWith('http_') || toolName.startsWith('trace_')) return false
  const keyApproval = savedKeyApproval(toolName, args)
  if (toolName === 'node_propose_edit' || keyApproval === true) return true
  const mode = policy.permissionMode
  if (NODE_EDIT_TOOLS.includes(toolName)) return mode !== 'allow-edit' && mode !== 'allow-all'
  if (NODE_FILE_OPERATIONS.includes(toolName)) return mode !== 'allow-all'
  if (NODE_AGENT_TOOL_NAMES.includes(toolName) || NODE_REPOSITORY_READ_TOOLS.includes(toolName))
    return false

  // This tool only records a proposal. Accepting it is a separate owner action, never a
  // permission mode, tool call or automatic approval.
  if (toolName === REPLY_REVISION_TOOL || isSectionToolName(toolName)) return false

  // It goes on with a run that was already allowed, and only one this conversation started.
  if (toolName === ANSWER_FORM_TOOL) return false

  // Listing is filtered by the tool itself, including ancestors of scoped files. It never
  // grants access to the directory or needs approval to extend the scope.
  if (toolName === 'ls') return false

  // Out-of-scope file access always requires approval, whatever the mode says about writes.
  if (policy.outOfScopePath(toolName, args)) return true

  if (toolName === 'skill' && policy.skillNeedsApproval(args?.name)) return true

  // Core read tools: never need approval
  if (ORDINARY_READ_TOOLS.includes(toolName)) return false
  // The book tools a discussion in a book comes with only read, and only that book.
  if (policy.bookAnchored && BOOK_READ_TOOLS.has(toolName)) return false
  if (toolName === 'read_image' || toolName === 'look_at_drawing' || toolName === 'questions')
    return false

  // The one write with a mode of its own. It touches a single passage the person pointed
  // at, so letting it run unattended is a reasonable thing to want without opening up
  // `edit` on the whole vault. Anything short of `auto` falls through to the write rule.
  if (toolName === EDIT_SELECTION_TOOL) {
    if ((policy.toolModes[EDIT_SELECTION_TOOL] ?? 'ask') === 'auto') return false
  }

  // Feature writes need both their own mode and the ordinary write permission.
  if (DECK_WRITE_TOOLS.includes(toolName) && policy.getToolMode(toolName) !== 'auto') return true

  // Core edit tools: governed by permissionMode
  if (WRITE_TOOLS.includes(toolName)) {
    if (mode === 'allow-edit' || mode === 'allow-all') return false
    return true
  }
  if (['rm', 'mv', 'cp'].includes(toolName)) {
    if (mode === 'allow-all') return false
    return true
  }

  // Feature tools: governed by toolModes
  const toolMode = permissionKey ? policy.toolModes[permissionKey] : policy.getToolMode(toolName)
  // For enabled downloads, consent to every named key's recipient covers the download question.
  if (policy.interactive && toolMode === 'ask' && keyApproval === false && isDownloadTool(toolName))
    return false
  return toolMode !== 'auto'
}
