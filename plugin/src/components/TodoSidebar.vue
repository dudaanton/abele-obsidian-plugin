<template>
  <SidebarPanel class="abele-todo-sidebar">
    <TodoList :tasks="todoTasks" show-add-button>
      <template #lead
        ><DrawerViewSwitch icon="list-todo" :name="t('screens.panels.todo')"
      /></template>
    </TodoList>
  </SidebarPanel>
</template>

<script setup lang="ts">
import { t } from '@/i18n'
import DrawerViewSwitch from '@/components/obsidian/DrawerViewSwitch.vue'
import SidebarPanel from './obsidian/SidebarPanel.vue'
import TodoList from './TodoList.vue'
import { toRef } from 'vue'

import { useSortedTasks } from '@/composables/useSortedTasks'
import { pausedWhileHidden } from '@/helpers/pausedWhileHidden'
import { providePanelActive } from '@/composables/usePanelComputed'
const props = withDefaults(defineProps<{ active?: boolean }>(), { active: true })
const active = toRef(props, 'active')
providePanelActive(active)
const tasks = useSortedTasks(active)

const todoTasks = pausedWhileHidden(active, () =>
  tasks.value.filter((t) => !t.taskNotFound && !t.date && !t.due)
)
</script>
