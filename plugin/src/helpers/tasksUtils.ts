import dayjs from 'dayjs'
import { AbeleConfig } from '@/services/AbeleConfig'
import { cleanNoteName, escapeRegExp, pathToWikilink, resolvePath } from './pathsHelpers'
import { DATE_FORMAT } from '@/constants/dates'

export const taskLineRegex = /^-\s\[\s\]\s(\[\[[^[\]\r\n]*\]\])$/

/**
 * Parses a task line to extract the task file wikilink.
 * @param line - The task line to parse.
 * @returns The extracted task file wikilink, or null if the line is not a valid task line.
 */
export function parseTaskLine(line: string): string | null {
  const match = line.match(taskLineRegex)
  if (match) {
    return match[1]
  }
  return null
}

export function createTaskEmbedded(wikilink: string): string {
  return `- [ ] ${wikilink}`
}

export function createTaskEmbeddedFromPath(path: string, alias?: string): string {
  return createTaskEmbedded(pathToWikilink(path, alias))
}

export function getDefaultTaskName(): string {
  const date = dayjs().format('YYYYMMDDHHmmss')
  return `task ${date}`
}

export function taskLinkFromName(name: string): string {
  const { tasksFolder } = AbeleConfig.getInstance()

  return pathToWikilink(resolvePath(tasksFolder, name))
}

export function getNewTaskPathFromString(str: string): string {
  const cleaned = cleanNoteName(str)

  return resolvePath(AbeleConfig.getInstance().tasksFolder, `${cleaned}.md`)
}

export function createTaskLinkRegex(...filePaths: string[]): RegExp {
  const escapedPaths = filePaths.map((p) => p.replace(/\.md$/, '')).map(escapeRegExp)

  const pathsPattern = `(?:${escapedPaths.join('|')})`

  const finalPattern = `- \\[ \\] \\[\\[${pathsPattern}(?:\\|.*?)?\\]\\]`

  return new RegExp(finalPattern, 'gm')
}

/**
 * The text without the task links the regex finds. Where one is taken out, the blank lines that
 * were around it become one; every other blank line stays as written.
 */
export function removeTaskLinks(text: string, link: RegExp): string {
  if (text.search(link) < 0) return text
  const around = new RegExp(`\\n*(?:${link.source})(?:\\n*(?:${link.source}))*\\n*`, 'g')
  return text.replace(around, (removed) => {
    const lines = removed.replace(link, '').length
    return '\n'.repeat(Math.min(lines, 2))
  })
}

export function cleanTaskName(fileName: string): string {
  return cleanNoteName(fileName)
}

export function getRecurrentTaskTitle(content: string, date?: dayjs.Dayjs) {
  const lines = content.split('\n').filter((line: string) => line.trim() !== '')
  const rawTitle = date ? `${lines[0]} ${date.format(DATE_FORMAT)}` : lines[0]
  return lines.length > 0 ? cleanTaskName(rawTitle) || 'New Task' : 'New Task'
}
