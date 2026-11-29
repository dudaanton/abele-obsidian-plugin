<template>
  <div class="abele-header-view abele-header-view--spread">
    <div class="abele-header-view__icons-set"><slot name="previous" /></div>
    <slot />
    <div class="abele-header-view__icons-set"><slot name="next" /></div>
  </div>
</template>
