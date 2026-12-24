import { z } from 'zod'
import type { PathTarget } from '@/node/NodePathModel'
import type { DebuggerBinding } from './DebuggerBinding'
import type { DebugSources } from './DebugSources'

// The session looked at, as it is kept between restarts: which node sessions to observe again
// and what the person added to them. It never holds enough to start or control a program.

/** What was kept, when it still reads as a selection. */
export function readSelection(raw: unknown) {
  return z
    .object({
      sessionId: z.string().min(1).max(128),
      sessions: z.array(z.string().min(1).max(128)).max(256).default([]),
      entries: z
        .array(z.object({ sessionId: z.string(), path: z.string().max(4096) }))
        .max(256)
        .default([]),
      attachments: z
        .array(z.object({ sessionId: z.string().min(1).max(128), key: z.string().min(1).max(128) }))
        .max(256)
        .default([]),
      target: z.unknown(),
      watches: z
        .array(
          z.object({
            sessionId: z.string().min(1).max(128),
            expression: z.string().min(1).max(16384),
          })
        )
        .max(256)
        .default([]),
      forgottenBreakpoints: z
        .array(
          z.object({
            sessionId: z.string().min(1).max(128),
            id: z.string().min(1).max(128),
          })
        )
        .max(256)
        .default([]),
      sources: z
        .array(
          z.object({
            sourceId: z.string().max(128),
            sessionId: z.string().min(1).max(128).optional(),
            path: z.string().max(4096),
            incarnation: z.string().max(128),
          })
        )
        .max(256)
        .default([]),
    })
    .safeParse(raw)
}

/** The folder a kept selection is of, to tell two selections of one folder. */
export function selectionTarget(selection: unknown) {
  if (!selection || typeof selection !== 'object') return undefined
  const target = (selection as { target?: Partial<PathTarget> }).target
  return target && typeof target === 'object'
    ? JSON.stringify([target.registrationId, target.nodeId, target.kind, target.id])
    : undefined
}

/** The selected session with the others of its folder, in the shape `readSelection` takes. */
export function describeSelection(
  binding: DebuggerBinding,
  sessionId: string,
  target: PathTarget,
  siblings: DebuggerBinding[],
  files: DebugSources
) {
  const peers = [...new Set([binding, ...siblings])]
  return {
    sessionId,
    sessions: [
      ...new Set([sessionId, ...peers.flatMap((peer) => (peer.sessionId ? [peer.sessionId] : []))]),
    ].slice(0, 256),
    target,
    entries: peers.flatMap((peer) =>
      peer.entryPath && peer.sessionId ? [{ sessionId: peer.sessionId, path: peer.entryPath }] : []
    ),
    attachments: peers
      .flatMap((peer) =>
        peer.attachmentKey && peer.sessionId
          ? [{ sessionId: peer.sessionId, key: peer.attachmentKey }]
          : []
      )
      .slice(0, 256),
    watches: peers
      .flatMap((peer) =>
        peer.sessionId
          ? peer.controller.session.watches.slice(0, 128).map(({ expression }) => ({
              sessionId: peer.sessionId,
              expression,
            }))
          : []
      )
      .slice(0, 256),
    forgottenBreakpoints: peers
      .flatMap((peer) =>
        peer.sessionId
          ? [...peer.forgottenBreakpoints].map((id) => ({ sessionId: peer.sessionId, id }))
          : []
      )
      .slice(0, 256),
    sources: peers
      .flatMap((peer) => {
        const id = peer === binding ? sessionId : peer.sessionId
        const incarnation = peer.controller.snapshot?.incarnation
        const known = new Map(
          [...(files.of(peer) ?? [])].filter(
            ([, source]) => source.debugSessionId === id && source.incarnation === incarnation
          )
        )
        if (id && incarnation)
          for (const point of peer.controller.knownBreakpoints()) {
            if (
              known.has(point.sourceId) ||
              point.file === point.sourceId ||
              /^(?:\/|[a-z]+:)|(?:^|\/)\.\.(?:\/|$)/i.test(point.file)
            )
              continue
            known.set(point.sourceId, {
              path: point.file,
              debugSessionId: id,
              incarnation,
            })
          }
        return [...known]
      })
      .slice(0, 256)
      .map(([sourceId, source]) => ({
        sourceId,
        sessionId: source.debugSessionId,
        path: source.path,
        incarnation: source.incarnation,
      })),
  }
}
