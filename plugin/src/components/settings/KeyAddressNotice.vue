<template>
  <Setting
    v-for="one in shown"
    :key="one.destination.keyId + ' ' + one.destination.origin"
    class="abele-key-address-notice"
    :name="t('settings.keyAddress.waitTitle')"
    :error="failure || undefined"
  >
    <template #desc>
      <span class="mod-warning" role="alert">{{ presentUiMessage(one.message) }}</span>
    </template>
    <Button
      :text="t('settings.keyAddress.allow')"
      :disabled="busy"
      :tooltip="t('settings.keyAddress.allowTooltip', { ...labels(one) })"
      @click="allow(one)"
    />
  </Setting>
</template>

<script setup lang="ts">
/**
 * A row under a service whose key waits, because no person chose its address: says so and allows
 * exactly that address. Draws nothing while the key goes where the settings say.
 */
import { computed, ref } from 'vue'
import { t } from '@/i18n'
import { presentUiMessage } from '@/i18n/streamBErrors'
import Setting from '../obsidian/Setting.vue'
import Button from '../obsidian/Button.vue'
import { AbeleConfig } from '@/services/AbeleConfig'
import { httpOrigin } from '@/secrets/DestinationPolicy'
import { waitingServices, type WaitingService } from '@/secrets/destinations'
import { allowWaitingService, keyConsentError } from '@/secrets/manualConsent'

const props = defineProps<{
  /** The keys the service sends; empty names are ignored. */
  keyIds: (string | undefined)[]
  address: string | undefined
}>()
const emit = defineEmits<{ (e: 'allowed'): void }>()

const config = AbeleConfig.getInstance()
const busy = ref(false)
const failure = ref('')
/** The device's own list is not reactive; an allowed address is read again. */
const revision = ref(0)

const shown = computed(() => {
  void config.version.value
  void revision.value
  const origin = props.address ? httpOrigin(props.address) : null
  return waitingServices(config).filter(
    ({ destination }) => destination.origin === origin && props.keyIds.includes(destination.keyId)
  )
})
const labels = ({ destination }: WaitingService) => ({
  name: destination.name,
  origin: destination.origin,
})

const allow = async ({ destination }: WaitingService) => {
  busy.value = true
  failure.value = ''
  try {
    await allowWaitingService(destination)
    emit('allowed')
  } catch (error) {
    failure.value = keyConsentError(error)
  } finally {
    busy.value = false
    revision.value++
  }
}
</script>
