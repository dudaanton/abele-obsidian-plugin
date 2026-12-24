import { z } from 'zod'
import { t } from '@/i18n'
import { nodeAdvertisesMethod } from '@/node/advertisedMethods'
import type { PathTarget } from '@/node/NodePathModel'
import type { DebuggerBinding } from './DebuggerBinding'
import type { DebuggerService } from './DebuggerService'
import type { PendingPoints } from './PendingPoints'
import { attachmentSchema, type Attachment } from './trace/attachment'

export interface SourceAdmission {
  message: string
  code?: string
  attachment?: Attachment
}
type AdmittingSessions = Pick<
  DebuggerService,
  'admitFile' | 'debugFor' | 'fileBinding' | 'folder' | 'registerSource'
>

/** Asks the node to take a file into a running session, one request at a time for each file. */
export class SourceAdmissions {
  private readonly admissions = new Map<string, Promise<SourceAdmission>>()
  constructor(
    private readonly service: AdmittingSessions,
    private readonly pending: PendingPoints
  ) {}
  clear() {
    this.admissions.clear()
  }
  async admitSessionFile(binding: DebuggerBinding, path: string): Promise<SourceAdmission> {
    const snapshot = binding.controller.snapshot
    const target =
      this.service.folder(binding) ??
      (snapshot && {
        registrationId: binding.registrationId,
        nodeId: snapshot.target.node_id,
        projectId: snapshot.target.project_id,
        kind: snapshot.target.worktree_id ? ('worktree' as const) : ('workspace' as const),
        id: snapshot.target.worktree_id ?? snapshot.target.workspace_id ?? '',
      })
    if (!target?.id) return { message: t('debug.sourceUnavailable') }
    return this.service.admitFile(target, path, true, binding)
  }
  async admitFile(
    target: PathTarget,
    path: string,
    recheck = false,
    sessionBinding?: DebuggerBinding
  ): Promise<SourceAdmission> {
    let binding = sessionBinding
    if (!binding) {
      try {
        binding = this.service.fileBinding(target, path)
      } catch (error) {
        console.debug('[debugger] Source needs an explicit process', path, error)
        return { message: '' }
      }
    }
    if (!binding || !/\.(?:[cm]?[jt]s|[jt]sx)$/.test(path)) return { message: '' }
    if (/^(?:\/|[a-z]:)|\\|(?:^|\/)\.\.(?:\/|$)|(?:^|\/)\.git(?:\/|$)|\0/i.test(path))
      return { message: t('debug.sourceOutside') }
    if (/\.d\.[cm]?ts$/.test(path)) return sourceRefusal('debugger_source_declaration')
    const sessionId = binding.sessionId
    const incarnation = binding.controller.snapshot?.incarnation
    if (!sessionId || !incarnation) return { message: '' }
    const generation = binding.connection.authorizationGeneration
    const client = binding.connection.client
    const key = JSON.stringify([
      binding.registrationId,
      binding.conversationId,
      sessionId,
      incarnation,
      generation,
      path,
    ])
    const pending = this.admissions.get(key)
    if (pending !== undefined) return pending
    const current = () =>
      binding.controller.current &&
      binding.connection.authorizationGeneration === generation &&
      binding.connection.client === client &&
      binding.sessionId === sessionId &&
      binding.controller.snapshot?.incarnation === incarnation
    const attempt = (async () => {
      try {
        if (!current()) return { message: '' }
        // Mapped files need the same coalescing as new admissions: several open views can
        // otherwise apply the same pending record point while its first save is still running.
        if (!recheck && this.service.debugFor(target, path, sessionBinding)) {
          await this.pending.applyPendingFile(target, path, binding, !!sessionBinding)
          return { message: '' }
        }
        if (!nodeAdvertisesMethod(client, 'debugger.v1.addSources')) {
          return { message: t('debug.sourceUpdate') }
        }
        const params = {
          operation_id: crypto.randomUUID(),
          debug_session_id: sessionId,
          sources: [path],
        }
        let response: unknown
        try {
          response = await client.request('debugger.v1.addSources', {
            ...params,
            include_diagnostics: true,
          })
        } catch (error) {
          // Older nodes reject unknown request fields before executing the operation.
          if (
            !error ||
            typeof error !== 'object' ||
            !('code' in error) ||
            error.code !== 'invalid_params'
          )
            throw error
          if (!current()) return { message: '' }
          response = await client.request('debugger.v1.addSources', params)
        }
        const result = z
          .object({
            incarnation: z.string(),
            sources: z.array(z.object({ source_id: z.string(), path: z.string() })),
            refused: z.array(z.object({ path: z.string(), code: z.string() })),
            attachment: attachmentSchema.optional(),
          })
          .parse(response)
        if (!current() || result.incarnation !== incarnation) return { message: '' }
        console.debug('[debugger] Source admission', path, result)
        // One requested file may come back under its canonical, symlink-resolved path.
        const accepted = result.sources.length === 1 && result.refused.length === 0
        for (const source of result.sources)
          this.service.registerSource(
            binding.registrationId,
            binding.conversationId,
            source.source_id,
            source.path,
            sessionId,
            incarnation,
            target,
            accepted ? path : source.path
          )
        const refusal = result.refused.find((r) => r.path === path)
        if (refusal) return { ...sourceRefusal(refusal.code), attachment: result.attachment }
        if (accepted) await this.pending.applyPendingFile(target, path, binding, !!sessionBinding)
        return {
          message: accepted ? '' : t('debug.sourceUnavailable'),
          attachment: result.attachment,
        }
      } catch (error) {
        console.debug('[debugger] Source admission failed', error)
        this.admissions.delete(key)
        if (!current()) return { message: '' }
        if (error && typeof error === 'object' && 'code' in error)
          return sourceRefusal(String(error.code))
        return { message: t('debug.sourceUnavailable') }
      }
    })()
    this.admissions.set(key, attempt)
    // Coalesce requests in flight; a refusal must be rechecked after a file is restored/rebuilt.
    void attempt.finally(() => {
      if (this.admissions.get(key) === attempt) this.admissions.delete(key)
    })
    return attempt
  }
}

export function sourceRefusal(code: string): SourceAdmission {
  if (code === 'project_untrusted') return { message: t('node.error.trust'), code }
  if (code === 'debugger_source_no_map') return { message: t('debug.sourceMap') }
  if (code === 'debugger_source_changed') return { message: t('debug.sourceChanged') }
  if (code === 'debugger_source_test') return { message: t('debug.sourceTest') }
  if (code === 'debugger_source_declaration') return { message: t('debug.sourceDeclaration') }
  if (code === 'debugger_source_generated') return { message: t('debug.sourceGenerated') }
  if (code === 'debugger_source_outside_folder') return { message: t('debug.sourceOutside') }
  if (code === 'debugger_source_conflict') return { message: t('debug.sourceConflict') }
  if (code === 'debugger_source_limit') return { message: t('debug.sourceLimit') }
  if (code === 'debugger_source_unavailable') return { message: t('debug.sourceUnreadable') }
  return { message: t('debug.sourceUnavailable'), code }
}
