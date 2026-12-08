<template>
  <div class="soft-index-panel main-right-panel">
    <el-radio-group :model-value="tab" class="mt-3" @change="changeTab">
      <el-radio-button v-for="(label, index) in tabs" :key="index" :value="index" :label="label" />
    </el-radio-group>
    <div class="main-block">
      <Service v-if="tab === 0" :type-flag="typeFlag" :title="title">
        <template #tool-left>
          <div class="ml-4 flex min-w-0 items-center gap-3">
            <span v-if="endpoint" class="min-w-0 truncate text-xs">
              {{ t('serviceEndpoint') }}:
              <code class="select-text">{{ endpoint }}</code>
            </span>
            <el-button link @click="changeTab(1)">{{ t('configure') }}</el-button>
            <el-tooltip v-if="runningVersion" :content="t('openApi')" :show-after="600">
              <el-button
                style="color: #01cc74"
                class="button"
                link
                :aria-label="t('openApi')"
                @click.stop="openApi"
              >
                <yb-icon
                  style="width: 20px; height: 20px; margin-left: 10px"
                  :svg="import('@/svg/http.svg?raw')"
                />
              </el-button>
            </el-tooltip>
          </div>
        </template>
      </Service>
      <Settings v-show="tab === 1" ref="settingsRef" />
      <Logs v-if="tab === 2" />
    </div>
  </div>
</template>

<script lang="ts" setup>
  import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
  import { I18nT } from '@lang/index'
  import { AppModuleSetup } from '@/core/Module'
  import { BrewStore } from '@/store/brew'
  import router from '@/router/index'
  import Service from '@/components/ServiceManager/index.vue'
  import { forkTerminalRequest } from '@/util/ForkTerminalRequest'
  import { shell } from '@/util/NodeFn'
  import { MessageError } from '@/util/Element'
  import Settings from './Settings.vue'
  import Logs from './Logs.vue'
  import { title, typeFlag } from './Module'
  import { t } from './lang'
  import { apiUrl } from '../shared/settings'

  const { tab, checkVersion } = AppModuleSetup(typeFlag)
  const strataModule = BrewStore().module(typeFlag)
  strataModule.fetchInstalled(true).catch(() => {})
  const runningVersion = computed(() => strataModule.installed.find((item) => item.run))

  const settingsRef = ref()
  const endpoint = ref('')

  const tabs = computed(() => [I18nT('base.service'), t('settingsTitle'), I18nT('base.log')])

  const loadEndpoint = async () => {
    endpoint.value = ''
    if (!runningVersion.value) return
    try {
      const res = await forkTerminalRequest(
        `app-fork:${typeFlag}`,
        ['getSettings'],
        t('requestTimeout'),
        30_000
      )
      if (res?.code === 0) endpoint.value = apiUrl(res.data.active ?? res.data.settings)
    } catch {}
  }

  const changeTab = async (index: number) => {
    if (index === tab.value) return
    if (tab.value === 1 && !(await settingsRef.value?.canLeave())) return
    tab.value = index
    if (index === 0) await loadEndpoint()
  }

  watch(
    () => runningVersion.value?.run,
    () => {
      if (tab.value === 0) loadEndpoint()
    }
  )

  async function openApi() {
    const res = await forkTerminalRequest(
      `app-fork:${typeFlag}`,
      ['getSettings'],
      t('requestTimeout'),
      30_000
    )
    if (res?.code !== 0) {
      MessageError(res?.msg ?? t('requestFailed'))
      return
    }
    await shell.openExternal(apiUrl(res.data.active ?? res.data.settings))
  }

  let removeGuard: (() => void) | undefined
  onMounted(() => {
    loadEndpoint()
    removeGuard = router?.beforeEach(async (to: any, from: any) => {
      if (from.path === '/strata' && to.path !== from.path)
        return (await settingsRef.value?.canLeave()) ?? true
      return true
    })
  })
  onUnmounted(() => removeGuard?.())

  checkVersion()
</script>
