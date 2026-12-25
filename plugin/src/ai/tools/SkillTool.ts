import type { AgentTool } from '../client'
import { GlobalStore } from '@/stores/GlobalStore'
import { TFile } from 'obsidian'
import { describedLazily } from './lazyDescription'
import { AbeleConfig } from '@/services/AbeleConfig'
import { AgentRegistry } from '../agents/AgentRegistry'
import type { AgentDefinition } from '../agents/types'
import type { ScopeResolver } from '../ScopeResolver'

export interface SkillInfo {
  path: string
  name: string
  description: string
}

export function discoverSkills(): SkillInfo[] {
  const { app } = GlobalStore.getInstance()
  const results: SkillInfo[] = []
  for (const file of app.vault.getMarkdownFiles()) {
    const cache = app.metadataCache.getFileCache(file)
    if (cache?.frontmatter?.type === 'abele-skill') {
      const name = cache.frontmatter.name
      if (!name) continue
      if (cache.frontmatter.enabled === false) continue
      results.push({
        path: file.path,
        name: String(name),
        description: String(cache.frontmatter.description || ''),
      })
    }
  }
  return results.sort((a, b) => a.name.localeCompare(b.name))
}

function skillsFolder(): string {
  return (AbeleConfig.getInstance().ai?.skillsFolder ?? '').trim().replace(/^\/+|\/+$/g, '')
}

export function composerSkills(scope?: ScopeResolver): SkillInfo[] {
  const folder = skillsFolder()
  const priority = (skill: SkillInfo) => {
    if (folder && skill.path.startsWith(`${folder}/`)) return 0
    return scope?.isInScope(skill.path) ? 1 : 2
  }
  return discoverSkills().sort((a, b) => a.name.localeCompare(b.name) || priority(a) - priority(b))
}

export function offeredSkills(
  agent: AgentDefinition | null,
  scope?: ScopeResolver,
  ceiling?: ReadonlySet<string>
): SkillInfo[] {
  return resolveSkills(agent, scope, ceiling).skills
}

function resolveSkills(
  agent: AgentDefinition | null,
  scope?: ScopeResolver,
  ceiling?: ReadonlySet<string>
) {
  const folder = skillsFolder()
  const discovered = discoverSkills()
  const candidates = agent
    ? AgentRegistry.getInstance().visibleSkills(agent, discovered)
    : discovered
  const byName = new Map<string, SkillInfo[]>()
  for (const skill of candidates) {
    const matches = byName.get(skill.name)
    if (matches) matches.push(skill)
    else byName.set(skill.name, [skill])
  }
  const skills: SkillInfo[] = []
  for (const [name, matches] of byName) {
    if (ceiling && !ceiling.has(name)) continue
    const inFolder = folder
      ? matches.find((skill) => skill.path.startsWith(`${folder}/`))
      : undefined
    const inScope = matches.find((skill) => scope?.isInScope(skill.path))
    const canUseFallback = agent?.skillsMode === 'selected' ? matches.length === 1 : !folder
    const fallback = canUseFallback ? matches[0] : undefined
    const chosen = inFolder ?? inScope ?? fallback
    if (chosen) skills.push(chosen)
  }
  return { skills, vaultHasSkills: discovered.length > 0 }
}

export function skillNeedsApproval(
  name: unknown,
  agent: AgentDefinition | null,
  scope: ScopeResolver,
  ceiling?: ReadonlySet<string>
): boolean {
  return (
    typeof name === 'string' &&
    !offeredSkills(agent, scope, ceiling).some((skill) => skill.name === name)
  )
}

export async function loadSkillContent(
  skillName: string,
  skills = discoverSkills()
): Promise<string | null> {
  const { app } = GlobalStore.getInstance()
  const skill = skills.find((s) => s.name === skillName)
  if (!skill) return null

  const file = app.vault.getAbstractFileByPath(skill.path)
  if (!(file instanceof TFile)) return null

  const content = await app.vault.read(file)
  return content.replace(/^---[\s\S]*?---\n?/, '').trim() || null
}

function buildDescription(
  skills: SkillInfo[],
  vaultHasSkills: boolean,
  agent?: AgentDefinition | null
): string {
  if (skills.length === 0) {
    if (!vaultHasSkills) return 'No enabled skills are currently available in the vault.'
    if (
      agent?.skillsMode === 'none' ||
      (agent?.skillsMode === 'selected' && !agent.skills.length)
    ) {
      return 'No skills are switched on for this agent.'
    }
    return 'No skills are currently available for this agent under its skill settings and scope.'
  }

  const list = skills
    .map((s) => `- ${s.name}${s.description ? ': ' + s.description : ''}`)
    .join('\n')

  return `Load a skill by name to get detailed instructions for a specific task. When a user's request matches a skill, invoke it to get full instructions before proceeding.

Available skills:
${list}`
}

export function createSkillTool(
  options: { agentId?: string; scope?: ScopeResolver; skillCeiling?: ReadonlySet<string> } = {}
): AgentTool {
  const agentOf = (id = options.agentId) => (id ? AgentRegistry.getInstance().get(id) : null)
  const tool: Omit<AgentTool, 'description'> = {
    name: 'skill',
    label: 'Skill',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'The skill name to load' },
      },
      required: ['name'],
    },
    execute: async (_id, params, _signal, ctx) => {
      const skillName = params.name as string
      if (!skillName) throw new Error('Missing required parameter: name')

      const agent = agentOf(ctx?.agentId)
      const ceiling = ctx?.skillCeiling ?? options.skillCeiling
      if (ceiling && !ceiling.has(skillName)) {
        throw new Error(`Skill "${skillName}" is outside this delegated run’s skill ceiling.`)
      }
      const offered = offeredSkills(agent, ctx?.scope ?? options.scope, ceiling)
      const isOffered = offered.some((skill) => skill.name === skillName)
      if (ctx && !ctx.approved && !isOffered) {
        throw new Error(
          `Skill "${skillName}" requires approval: it is not offered by this agent's skills folder, scope and selection.`
        )
      }
      // Resolve from the offered candidates first: a foreign namesake cannot impersonate
      // a skill whose name passed approval. Direct user/script choices can still load others.
      const candidates = isOffered ? offered : ctx?.approved || !ctx ? discoverSkills() : []
      const content = await loadSkillContent(skillName, candidates)
      if (content === null) {
        const available = offered.map((s) => s.name).join(', ')
        throw new Error(`Skill "${skillName}" not found. Available: ${available || 'none'}`)
      }

      return { content: [{ type: 'text', text: content }] }
    },
  }
  return describedLazily(tool, () => {
    if (!GlobalStore.getInstance().app) return buildDescription([], false)
    const agent = agentOf()
    const { skills, vaultHasSkills } = resolveSkills(agent, options.scope, options.skillCeiling)
    return buildDescription(skills, vaultHasSkills, agent)
  })
}
