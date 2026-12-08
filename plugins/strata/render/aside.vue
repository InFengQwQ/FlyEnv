<template>
  <li
    v-if="showItem !== false"
    :class="'non-draggable' + (currentPage === `/${typeFlag}` ? ' active' : '')"
    @click="nav"
  >
    <div class="left">
      <div class="icon-block" :class="{ run: serviceRunning }">
        <yb-icon style="padding: 6px" :svg="icon()" width="30" height="30" />
      </div>
      <span class="title">{{ title }}</span>
    </div>
    <ServiceSwitch
      v-model="serviceRunning"
      :disabled="serviceDisabled"
      :disabled-tooltip="serviceDisabledTooltip"
      @click.stop="stopNav"
      @change="switchChange()"
    />
  </li>
</template>

<script lang="ts" setup>
  import { reactive } from 'vue'
  import { AsideSetup, AppServiceModule } from '@/core/ASide'
  import ServiceSwitch from '@/components/Aside/ServiceSwitch.vue'
  import { icon, title, typeFlag } from './Module'

  const {
    showItem,
    serviceDisabled,
    serviceDisabledTooltip,
    serviceRunning,
    serviceFetching,
    groupDo,
    currentPage,
    switchChange,
    nav,
    stopNav
  } = AsideSetup(typeFlag)
  AppServiceModule[typeFlag] = reactive({
    showItem,
    serviceDisabled,
    serviceRunning,
    serviceFetching,
    groupDo,
    switchChange
  })
</script>
