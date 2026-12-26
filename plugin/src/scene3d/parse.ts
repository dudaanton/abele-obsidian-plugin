import { parseYaml } from 'obsidian'
import type { SceneSpec } from './geometry'
import type { DrawingSpec } from './drawing'

export function parseSceneBlock(source: string): SceneSpec | DrawingSpec {
  if (source.length > 24000) throw new Error('Use a scene source of at most 24,000 characters.')
  const spec = parseYaml(source) as SceneSpec | DrawingSpec | null
  if (!Array.isArray(spec?.objects) || !spec.objects.length) {
    throw new Error('Add an objects list with at least one scene object.')
  }
  return spec
}

export function parseScene(source: string): SceneSpec {
  const scene = parseSceneBlock(source)
  if (isDrawingScene(scene)) throw new Error('Use the drawing renderer for look: drawing.')
  return scene
}

export function isDrawingScene(scene: SceneSpec | DrawingSpec): scene is DrawingSpec {
  return scene.look === 'drawing'
}
