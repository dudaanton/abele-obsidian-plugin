import { nodeActionError } from './errorWords'
import { UiError, uiMessage } from '@/i18n/streamBErrors'
import { t } from '@/i18n'
import { Platform } from 'obsidian'
import { NodeSuggestModal } from '@/components/nodeWork/NodeSuggestModal'
import { confirmDialog } from '@/components/obsidian/dialogs'
import { NodeService } from './NodeService'
import { agentChoices, nodeProviders, type AgentChoice } from './providers'
import { nodeAgentOwnerMode } from './nodeAgentTools'
import { configureOwnerPermissionMode } from './toolPermissions'
import { openNodeAgentSettings } from './openNodeAgentSettings'
import { preferredAgentChoices, lastNodeAgent, rememberNodeAgent } from './agentPreference'
import { bindPathTarget } from './nodePathChat'
import { NodePathMutations } from './NodePathMutations'
import { openNodePathTab } from './nodePathNavigation'
import type { NodePathModel, PathTarget } from './NodePathModel'
import { nodePathAction } from './nodePathAction'
import { GlobalStore } from '@/stores/GlobalStore'

const app = () => GlobalStore.getInstance().app

/** The glyph of an agent in the chooser: the node's own agents and ACP ones apart. */
const agentIcon = (provider: string): string =>
  provider === 'acp' ? 'plug' : provider === 'fake' ? 'flask-conical' : 'bot'

/** The agents' rows in the chooser, as the new-chat list and a test fixture show them. */
export function agentSuggestions(choices: AgentChoice[]) {
  return choices.map((c) => ({
    id: agentChoiceId(c),
    title: c.label,
    ...(c.permissionNote || c.unavailable
      ? { note: [c.permissionNote, c.unavailable].filter(Boolean).join(' · ') }
      : {}),
    ...(c.unavailable ? { disabled: c.unavailable } : {}),
    icon: agentIcon(c.provider),
    kind: c.agent ? t('streamB.pickerAcpAgent') : t('streamB.agent.11b39c'),
  }))
}
export const agentChoiceId = (c: AgentChoice): string =>
  c.agent ? `${c.provider}:${c.agent}` : c.provider

export async function newNodePathChat(
  model: NodePathModel,
  target = model.current.value,
  initialText?: string
): Promise<void> {
  if (!target) throw new UiError(uiMessage('streamB.chooseAFolderOrWorktreeFirst.007e1a'))
  if (!model.capabilities.value.includes('node_path_execution'))
    throw new UiError(uiMessage('streamB.updateThisNodeToEnableChatsBound.ad6e82'))
  const bound = Object.freeze({ ...target }),
    connection = NodeService.getInstance().connection(model.registrationId)
  const providers = nodeProviders(await connection.client.describe())
  const recent = [...(model.sessions?.value ?? [])].sort((a, b) =>
    b.session.created_at.localeCompare(a.session.created_at)
  )[0]?.session
  const choices = preferredAgentChoices(
    agentChoices(providers),
    providers,
    lastNodeAgent(model.nodeId, app()) ??
      (recent?.agent ? `${recent.provider}:${recent.agent}` : recent?.provider)
  )
  new NodeSuggestModal(
    app(),
    agentSuggestions(choices).map((item, index) => {
      const choice = choices[index]
      const blocked =
        !choice.unavailable &&
        !!choice.permissionNote &&
        nodeAgentOwnerMode(model.nodeId, choice.provider) !== 'allow-all'
      return blocked
        ? {
            ...item,
            id: `settings:${agentChoiceId(choice)}`,
            icon: 'alert-circle',
            warning: choice.permissionNote,
            note: choice.unavailable || undefined,
          }
        : { ...item, note: choice.unavailable || undefined }
    }),
    t('streamB.chooseTheAgent.8f3bf5'),
    (item) => {
      if (item.id.startsWith('settings:')) {
        const choice = choices.find((c) => `settings:${agentChoiceId(c)}` === item.id)
        if (choice)
          void openNodeAgentSettings(
            model.nodeId,
            NodeService.getInstance().nodes.value.find((node) => node.id === model.registrationId)
              ?.label ?? t('streamB.node.e93372'),
            choice.provider
          )
        return
      }
      const choice = choices.find((c) => agentChoiceId(c) === item.id && !c.unavailable)
      startNodePathChat(model, bound, choice, initialText)
    }
  ).open()
}

/**
 * A new chat with this agent at this place on the node, opened in the sidebar beside the other
 * chats; `initialText` goes into its draft, never sent.
 */
export function startNodePathChat(
  model: NodePathModel,
  target: PathTarget,
  choice: AgentChoice | undefined,
  initialText?: string
): void {
  const bound = Object.freeze({ ...target }),
    connection = NodeService.getInstance().connection(model.registrationId)
  nodePathAction(async () => {
    const approved = await approveNodePathExecution(model, bound).catch((error: unknown) => {
      throw nodeActionError(error, 'Chat')
    })
    if (!approved) return
    if (!choice) throw new UiError(uiMessage('streamB.theSelectedAgentIsNoLongerAvailable.b7a53d'))
    const session = await new NodePathMutations(connection.client)
      .session(
        bound,
        t('streamB.newChat.db1838'),
        choice.provider,
        ...(choice.agent ? [choice.agent] : [])
      )
      .catch((error: unknown) => {
        throw nodeActionError(error, 'Chat')
      })
    model.error.value = ''
    await configureOwnerPermissionMode(
      connection.client,
      session.session_id,
      nodeAgentOwnerMode(bound.nodeId, choice.provider),
      choice.provider
    )
    rememberNodeAgent(bound.nodeId, choice, app())
    // The returned session already carries this exact target. Refresh drawer metadata
    // in the background; recursively listing its files is not part of opening a chat.
    void model.refresh().catch((error: unknown) => model.report(error))
    model.selectedChat.value = session.session_id
    await openNodePathTab(
      app().workspace,
      { kind: 'chat', target: bound, sessionId: session.session_id, title: session.title },
      Platform.isMobile,
      ...(initialText ? [initialText] : [])
    )
  })
}
export async function chooseSessionWorktree(
  model: NodePathModel,
  sessionId: string
): Promise<void> {
  if (!model.capabilities.value.includes('node_path_execution'))
    throw new UiError(uiMessage('streamB.updateThisNodeToEnableSessionWorktree.31708c'))
  const connection = NodeService.getInstance().connection(model.registrationId)
  const session = await connection.client.getSession(sessionId)
  if (session.native_session_id && !model.capabilities.value.includes('node_path_native_switching'))
    throw new UiError(uiMessage('streamB.thisNodeCannotSafelyContinueAProvider.9a5301'))
  const binding = await connection.client.nodePath.sessionWorktreeGet({ session_id: sessionId })
  const from = bindPathTarget(
    { nodeId: model.nodeId, registrationId: model.registrationId },
    binding.project_id,
    binding.target
  )
  const targets = model.targets.value.filter(
    (translationItem) =>
      translationItem.projectId === from.projectId &&
      (translationItem.id !== from.id || translationItem.kind !== from.kind) &&
      !model.copy(translationItem)?.missing
  )
  new NodeSuggestModal(
    app(),
    targets.map((translationItem) => ({
      id: translationItem.id,
      title:
        model.copy(translationItem)?.branch ??
        model.folders.value.find((f) => f.id === translationItem.projectId)?.name ??
        t('streamB.folder.74ccd4'),
      note: model.copy(translationItem)?.path,
      icon: 'git-branch',
      kind: t('streamB.worktree.c893ba'),
    })),
    t('streamB.moveThisIdleChatToAWorktree.cfe156'),
    (item) =>
      nodePathAction(async () => {
        const to = targets.find((translationItem) => translationItem.id === item.id)
        if (!to || !(await approveNodePathExecution(model, to))) return
        await new NodePathMutations(connection.client).switch(sessionId, from, to)
        await model.refresh()
      }),
    t('streamB.noOtherAvailableWorktreeInThisFolder.024797')
  ).open()
}
export async function approveNodePathExecution(
  model: NodePathModel,
  target: PathTarget,
  purpose: 'agent' | 'debugger' = 'agent'
): Promise<boolean> {
  const connection = NodeService.getInstance().connection(model.registrationId)
  if (connection.state.value !== 'connected')
    throw new UiError(uiMessage('streamB.reconnectBeforeApprovingAgentExecution.f803e9'))
  const folder = model.folders.value.find((f) => f.id === target.projectId),
    copy = model.copy(target)
  const project = await connection.client.getProject(target.projectId)
  if (
    project.trust !== 'trusted' &&
    !(await confirmDialog({
      title: purpose === 'debugger' ? t('debug.executionTitle') : t('node.trust.title'),
      message: t(purpose === 'debugger' ? 'debug.executionMessage' : 'node.trust.message', {
        path: copy?.path ?? folder?.path ?? project.root_path,
      }),
      confirmText: t('node.trust.allow'),
    }))
  )
    return false
  const mutations = new NodePathMutations(connection.client)
  if (project.trust !== 'trusted') await mutations.trust(target.projectId)
  await mutations.execution(target)
  return true
}
