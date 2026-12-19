import { computed, onBeforeUnmount, ref, watch, type ComputedRef } from 'vue'
import type { ViewerImage } from '@/helpers/viewerImage'

/** A selected image owns its temporary URL; late reads never revive a closed viewer. */
export function useViewerImageSource(image: ComputedRef<ViewerImage>) {
  const loaded = ref(''),
    loading = ref(false),
    failed = ref(false)
  let generation = 0
  const release = () => {
    if (loaded.value) URL.revokeObjectURL(loaded.value)
    loaded.value = ''
  }
  const stop = watch(
    image,
    async (current) => {
      const own = ++generation
      release()
      failed.value = false
      loading.value = !!current.load
      if (!current.load) return
      try {
        const blob = await current.load()
        if (own === generation) loaded.value = URL.createObjectURL(blob)
      } catch (error) {
        if (own === generation) failed.value = true
        console.debug('[Abele viewer] Image unavailable', error)
      } finally {
        if (own === generation) loading.value = false
      }
    },
    { immediate: true }
  )
  onBeforeUnmount(() => {
    ++generation
    stop()
    release()
  })
  return { url: computed(() => loaded.value || image.value.url), loading, failed }
}
