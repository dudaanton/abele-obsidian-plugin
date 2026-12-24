// Brings imported requests into the project: each into its folder under a name not yet taken,
// and the values the source named into the environment in use, never over one already there.
import { t } from '@/i18n'
import { saidWords } from '@/i18n/saidWords'
import { agentText } from '@/i18n/streamBText'
import type { RequestsModel } from './RequestsModel'
import type { Imported } from './importers'
import { freeName, reasonOf, requestIdFor } from './shapes'

export interface ImportOutcome {
  made: string[]
  /** The collections they went into, the first the one most went into. */
  collections: string[]
  /** Requests of the source not brought in, each with why. */
  skipped: string[]
  /** Values added to the environment, by name. */
  vars: string[]
  leftOut: string[]
  warnings?: string[]
}

export async function importInto(
  model: RequestsModel,
  imported: Imported,
  collection?: string
): Promise<ImportOutcome> {
  if (!model.state.collections.length && !model.state.environments.length) await model.loadSaved()
  const taken = new Set(model.state.collections.flatMap((c) => c.requests.map((r) => r.id)))
  const made: string[] = []
  const into = new Map<string, number>()
  try {
    for (const r of imported.requests) {
      const folder =
        requestIdFor(collection ?? r.collection ?? imported.collection, 'x').replace(
          /\/?x\.http$/,
          ''
        ) || 'Imported'
      into.set(folder, (into.get(folder) ?? 0) + 1)
      const name = freeName(folder, r.doc.name, taken)
      taken.add(requestIdFor(folder, name))
      made.push(await model.create(folder, name, { ...r.doc, name }, false))
    }
  } finally {
    // A partial import is visible too; do not reread every saved request after each write.
    await model.loadSaved()
  }
  let added: string[] = []
  const warnings = [...(imported.warnings ?? [])]
  // The requests are in by now: values that cannot be added are said, not taken for a failure.
  try {
    if (imported.vars.length) {
      if (!model.state.env) await model.createEnvironment('local')
      const env = model.state.env!
      const lacking = imported.vars.filter(
        (v, i) =>
          !env.vars.some((x) => x.key === v.key) &&
          imported.vars.findIndex((x) => x.key === v.key) === i
      )
      added = lacking.map((v) => v.key)
      if (added.length) await model.saveEnvironment({ ...env, vars: [...env.vars, ...lacking] })
    }
  } catch (e) {
    console.debug('[requests] Imported values not added', e)
    const names = (added.length ? added : imported.vars.map((v) => v.key)).join(', ')
    warnings.push(agentText('requests.import.valuesNotAdded', { names, reason: reasonOf(e) }))
    added = []
  }
  return {
    made,
    collections: [...into].sort((a, b) => b[1] - a[1]).map(([c]) => c),
    skipped: imported.skipped ?? [],
    vars: added,
    leftOut: imported.leftOut,
    ...(warnings.length ? { warnings } : {}),
  }
}

/**
 * What an import did, in a line or two: `Imported 3 requests into Orders; 1 skipped.` An agent
 * reads it in English; the notice passes `t` for the person's language.
 */
export function importWords(
  o: ImportOutcome,
  environment?: string,
  words: typeof t = agentText
): string {
  const own = (text: string) => (words === t ? saidWords(text) : text)
  const count = o.made.length
  const [first] = o.collections
  const where =
    o.collections.length > 1
      ? words('screens.request.importedMore', {
          name: first,
          count: o.collections.length - 1,
        })
      : (first ?? words('screens.request.importedProject'))
  return [
    o.skipped.length
      ? words('screens.request.importedSkipped', { count, where, skipped: o.skipped.length })
      : words('screens.request.imported', { count, where }),
    o.vars.length
      ? words('screens.request.importedVars', {
          environment: environment ?? words('screens.request.importedEnvironment'),
          names: o.vars.join(', '),
        })
      : '',
    o.leftOut.length
      ? words('screens.request.importedLeftOut', {
          names: o.leftOut.map(own).join(', '),
          example: '${abele_key:name}',
        })
      : '',
    ...(o.warnings ?? []).map(own),
  ]
    .filter(Boolean)
    .join(' ')
}
