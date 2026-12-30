import LectureDrawingBlock from '@/components/LectureDrawingBlock.vue'
import { MarkdownRenderChild, type MarkdownPostProcessorContext } from 'obsidian'
import Scene3dBlock from '@/components/Scene3dBlock.vue'
import { mountKit } from '@/components/obsidian/mount'
import { t } from '@/i18n'
import { isDrawingScene, parseSceneBlock } from '@/scene3d/parse'

export function registerScene3dCodeblock(
  registerFn: (
    language: string,
    handler: (source: string, el: HTMLElement, ctx: MarkdownPostProcessorContext) => void
  ) => void
) {
  registerFn('abele-3d', (source, el, ctx) => {
    try {
      const spec = parseSceneBlock(source)
      const mount = isDrawingScene(spec)
        ? mountKit(el, LectureDrawingBlock, { spec, source, sourcePath: ctx.sourcePath })
        : mountKit(el, Scene3dBlock, { spec, source, sourcePath: ctx.sourcePath })
      const child = new MarkdownRenderChild(el)
      child.register(mount.unmount)
      ctx.addChild(child)
    } catch (error) {
      el.textContent = t('screens.chart.error', {
        error: error instanceof Error ? error.message : String(error),
      })
    }
  })
}
