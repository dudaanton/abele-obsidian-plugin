import { workspaceTab } from '../helpers/workspaceTab'
// What the Requests view and a request's tab do on a click: open, send, the menus of a row, the
// environment's dialog, new requests and collections. Obsidian's menus and dialogs over the model.
import { t } from '@/i18n'
import { nodeFailure } from '@/node/errorWords'
import { Menu, Notice, Platform } from 'obsidian'
import type { HttpEnvironmentEdit as EnvironmentEdit } from '@/components/debugger/http/types'
import { openComponentDialog } from '@/modal/componentDialog'
import { GlobalStore } from '@/stores/GlobalStore'
import { RequestsService, type RequestsContext } from './RequestsService'
import type { RequestsModel } from './RequestsModel'
import { EnvironmentEditing } from './environmentEdit'
import { toCurl } from './resolve'
import { confirmDialog, promptDialog } from '@/components/obsidian/dialogs'
import { DebuggerService } from '@/debugger/DebuggerService'
import { serverAddress } from './projectContext'

export const REQUEST_TAB_VIEW = 'abele-request'

export const say = (e: unknown, fallback = t('screens.request.noAnswer')) => {
  console.debug('[requests] Action failed', e)
  new Notice(e instanceof Error ? nodeFailure(e, fallback) : fallback)
}
export const app = () => GlobalStore.getInstance().app

export async function openRequestTab(context: RequestsContext, id: string) {
  const { workspace } = app()
  const state = {
    registrationId: context.registrationId,
    projectId: context.projectId,
    ...(context.worktreeId ? { worktreeId: context.worktreeId } : {}),
    id,
  }
  const existing = workspace.getLeavesOfType(REQUEST_TAB_VIEW).find((l) => {
    const s = (l.view as { getState(): Record<string, unknown> }).getState()
    return (
      s.registrationId === state.registrationId &&
      s.projectId === state.projectId &&
      s.worktreeId === state.worktreeId &&
      s.id === id
    )
  })
  const leaf = existing ?? workspaceTab(workspace)
  await leaf.setViewState({ type: REQUEST_TAB_VIEW, state, active: true })
  await workspace.revealLeaf(leaf)
  // On a phone the request takes the screen: the drawer it was picked from closes.
  if (Platform.isPhone) workspace.leftSplit.collapse()
}

export function sendFromView(context: RequestsContext, id: string) {
  const model = RequestsService.instance().model(context)
  void model.send(id, { interactive: true }).catch((e) => say(e, t('screens.request.notSent')))
}

export async function copyCurl(model: RequestsModel, id: string) {
  const out = await model.prepared(id)
  await navigator.clipboard.writeText(toCurl(out))
  new Notice(t('screens.request.copied'))
}

export async function rename(context: RequestsContext, id: string) {
  const model = RequestsService.instance().model(context)
  const doc = model.entry(id).doc ?? (await model.rpc.get(model.projectId, id))
  const name = await promptDialog({
    title: t('screens.request.renameTitle'),
    value: doc.name,
    submitText: t('screens.request.rename'),
  })
  if (!name || name === doc.name) return
  const to = await model.rename(id, name)
  for (const leaf of app().workspace.getLeavesOfType(REQUEST_TAB_VIEW)) {
    const s = (leaf.view as { getState(): Record<string, unknown> }).getState()
    if (s.id === id && s.projectId === context.projectId)
      await leaf.setViewState({ type: REQUEST_TAB_VIEW, state: { ...s, id: to } })
  }
}

export async function remove(context: RequestsContext, id: string) {
  const model = RequestsService.instance().model(context)
  const name =
    model.state.collections.flatMap((c) => c.requests).find((r) => r.id === id)?.name ?? id
  const ok = await confirmDialog({
    title: t('screens.request.deleteTitle'),
    message: t('screens.request.deleteText', { name }),
    confirmText: t('kit.delete'),
  })
  if (!ok) return
  await model.remove(id)
  for (const leaf of app().workspace.getLeavesOfType(REQUEST_TAB_VIEW)) {
    const s = (leaf.view as { getState(): Record<string, unknown> }).getState()
    if (s.id === id && s.projectId === context.projectId) leaf.detach()
  }
}

export function requestMenu(context: RequestsContext, id: string, event: MouseEvent) {
  const model = RequestsService.instance().model(context)
  const menu = new Menu()
  menu.addItem((i) =>
    i
      .setTitle(t('screens.request.send'))
      .setIcon('send-horizontal')
      .onClick(() => {
        void openRequestTab(context, id).then(() => sendFromView(context, id))
      })
  )
  menu.addItem((i) =>
    i
      .setTitle(model.files?.get(id) ? t('requests.file.saveCopy') : t('screens.request.duplicate'))
      .setIcon('copy-plus')
      .onClick(() => {
        void model
          .duplicate(id)
          .then((copy) => openRequestTab(context, copy))
          .catch(say)
      })
  )
  if (!model.files?.get(id))
    menu.addItem((i) =>
      i
        .setTitle(t('screens.request.rename'))
        .setIcon('pencil')
        .onClick(() => void rename(context, id).catch(say))
    )
  menu.addItem((i) =>
    i
      .setTitle(t('screens.request.copyCurl'))
      .setIcon('terminal')
      .onClick(() => void copyCurl(model, id).catch(say))
  )
  if (!model.files?.get(id)) {
    menu.addSeparator()
    menu.addItem((i) =>
      i
        .setTitle(t('kit.delete'))
        .setIcon('trash-2')
        .setWarning(true)
        .onClick(() => void remove(context, id).catch(say))
    )
  }
  menu.showAtMouseEvent(event)
}

export function editEnvironment(model: RequestsModel) {
  const env = model.state.env
  if (!env) return
  const editing = new EnvironmentEditing(model, env)
  const dialog = openComponentDialog(
    async () => (await import('@/components/debugger/http/EnvironmentDialog.vue')).default,
    {
      environment: {
        name: env.name,
        vars: env.vars,
        stepHeader: !!env.step_header,
      } satisfies EnvironmentEdit,
      secrets: model.secrets(),
      file: model.files?.environments.find((e) => e.id === env.name)?.file,
      fileSecrets: model.files?.environments.find((e) => e.id === env.name)?.exposed,
      onMoveKey: (key: string, sourcePath?: string) => {
        void model.files
          ?.moveSecret(
            env.name,
            key,
            async (name, value) => {
              const { AbeleConfig } = await import('@/services/AbeleConfig')
              const { secrets } = await import('@/secrets/SecretStore')
              const config = AbeleConfig.getInstance()
              const unique = `${name}-${crypto.randomUUID().slice(0, 8)}`
              const keyId = `abele-secret-${crypto.randomUUID()}`
              secrets().set(keyId, value)
              await secrets().flush()
              config.ai.secrets ??= []
              config.ai.secrets.push({ id: crypto.randomUUID(), name: unique, keyId })
              await config.saveSettings()
              return unique
            },
            sourcePath
          )
          .then(async () => {
            await model.selectEnvironment(env.name)
            dialog.close()
            editEnvironment(model)
          })
          .catch(say)
      },
      onSave: (edit: EnvironmentEdit) => {
        void editing
          .save({
            name: edit.name,
            vars: edit.vars,
            ...(edit.stepHeader ? { step_header: true } : {}),
          })
          .then(() => dialog.close())
          .catch(say)
      },
      onRemove: () => {
        void model
          .removeEnvironment(env.name)
          .then(() => dialog.close())
          .catch(say)
      },
    },
    { key: 'abele-requests-environment' }
  )
}

export function environmentMenu(model: RequestsModel, event: MouseEvent) {
  const menu = new Menu()
  const fileEnvironments = model.files?.environments ?? []
  for (const name of model.state.environments.filter(
    (name) => !fileEnvironments.some((e) => e.id === name)
  ))
    menu.addItem((i) =>
      i
        .setTitle(name)
        .setChecked(name === model.state.environment)
        .onClick(() => void model.selectEnvironment(name).catch(say))
    )
  for (const file of new Set(fileEnvironments.map((e) => e.file))) {
    menu.addSeparator()
    menu.addItem((item) => item.setTitle(file).setDisabled(true))
    for (const environment of fileEnvironments.filter((e) => e.file === file))
      menu.addItem((item) =>
        item
          .setTitle(environment.name)
          .setChecked(environment.id === model.state.environment)
          .onClick(() => void model.selectEnvironment(environment.id).catch(say))
      )
  }
  if (model.state.environments.length) menu.addSeparator()
  menu.addItem((i) =>
    i
      .setTitle(t('screens.request.editEnv'))
      .setIcon('pencil')
      .setDisabled(!model.state.env)
      .onClick(() => editEnvironment(model))
  )
  menu.addItem((i) =>
    i
      .setTitle(t('screens.request.newEnv'))
      .setIcon('plus')
      .onClick(() => {
        void promptDialog({
          title: t('screens.request.newEnv'),
          placeholder: 'local',
          submitText: t('kit.create'),
        })
          .then((name) => (name ? model.createEnvironment(name) : undefined))
          .catch(say)
      })
  )
  menu.showAtMouseEvent(event)
}

export async function projectMenu(event: MouseEvent) {
  const service = RequestsService.instance()
  const menu = new Menu()
  const contexts = await service.contexts().catch((): RequestsContext[] => [])
  if (!contexts.length)
    menu.addItem((i) => i.setTitle(t('screens.request.noNode')).setDisabled(true))
  for (const c of contexts)
    menu.addItem((i) =>
      i
        .setTitle(c.node ? `${c.label} · ${c.node}` : (c.label ?? c.projectId))
        .setChecked(
          service.context.value?.projectId === c.projectId &&
            service.context.value.registrationId === c.registrationId &&
            service.context.value.worktreeId === c.worktreeId
        )
        .onClick(() => service.choose(c))
    )
  menu.showAtMouseEvent(event)
}

export async function newRequest(context: RequestsContext) {
  const model = RequestsService.instance().model(context)
  const name = await promptDialog({
    title: t('screens.request.newTitle'),
    placeholder: t('screens.request.newPlaceholder'),
    submitText: t('kit.create'),
  })
  if (!name) return
  await model.loadSaved()
  if (!model.state.env?.vars.some((v) => v.key === 'base' && !v.off && (v.secret || v.value))) {
    const binding = DebuggerService.instance.active.value
    const sameProject =
      binding?.registrationId === context.registrationId &&
      binding.controller.snapshot?.target.project_id === context.projectId
    const base = await promptDialog({
      title: t('screens.request.server'),
      value:
        (sameProject && serverAddress(binding.controller.session.output)) ||
        'http://localhost:3000',
      placeholder: 'http://localhost:3000',
      submitText: t('screens.request.createEnv'),
    })
    if (!base) return
    const url = new URL(base)
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error(t('screens.request.httpOnly'))
    if (model.state.env) {
      await model.saveEnvironment({
        ...model.state.env,
        vars: [
          ...model.state.env.vars.filter((v) => v.key !== 'base'),
          { key: 'base', value: base },
        ],
      })
    } else await model.createEnvironment('local', base)
  }
  const open = RequestsService.instance().openRequest.value
  const collection =
    (open &&
    open.registrationId === context.registrationId &&
    open.projectId === context.projectId &&
    open.id.includes('/')
      ? open.id.slice(0, open.id.lastIndexOf('/'))
      : undefined) ??
    model.state.collections[0]?.name ??
    'Requests'
  const id = await model.create(collection, name)
  await openRequestTab(context, id)
}

export async function newCollection(context: RequestsContext) {
  const name = await promptDialog({
    title: t('screens.request.newCollection'),
    placeholder: t('screens.request.collectionPlaceholder'),
    submitText: t('kit.create'),
  })
  if (name) await RequestsService.instance().model(context).createCollection(name)
}

/** Brings a request into sight in the Requests view: its project shown, its collection unfolded. */
export async function revealRequest(context: RequestsContext, id: string) {
  const service = RequestsService.instance()
  const shown = service.context.value
  if (
    shown?.registrationId !== context.registrationId ||
    shown.projectId !== context.projectId ||
    shown.worktreeId !== context.worktreeId
  )
    service.choose({
      registrationId: context.registrationId,
      projectId: context.projectId,
      ...(context.worktreeId ? { worktreeId: context.worktreeId } : {}),
    })
  service.openRequest.value = { ...context, id }
  const { openRequestsView } = await import('./views')
  await openRequestsView(app(), false)
  service.reveal.value = {
    collection:
      service.model(context).files?.collections.find((c) => c.requests.some((r) => r.id === id))
        ?.file.path ?? (id.includes('/') ? id.slice(0, id.lastIndexOf('/')) : 'Requests'),
    ids: [id],
    at: Date.now(),
  }
}
