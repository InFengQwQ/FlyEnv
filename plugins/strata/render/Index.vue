<template>
  <div class="soft-index-panel main-right-panel">
    <el-radio-group :model-value="tab" class="mt-3" @change="changeTab">
      <el-radio-button v-for="(label, index) in tabs" :key="index" :value="index" :label="label" />
    </el-radio-group>
    <div class="main-block">
      <Service v-if="tab === 0" :type-flag="typeFlag" :title="title">
        <template #tool-left>
          <div class="ml-4 flex min-w-0 items-center gap-3">
            <el-button link @click="changeTab(1)">{{ t('configure') }}</el-button>
            <el-popover placement="bottom" width="480" trigger="click" @show="loadConfigs">
              <template #reference>
                <el-button link class="min-w-0 w-full">
                  <span class="block min-w-0 truncate text-yellow-500"
                    >{{ t('selectedConfig') }}: {{ configName || t('none') }}</span
                  >
                </el-button>
              </template>
              <el-descriptions :column="1" border>
                <el-descriptions-item :label="t('selectedConfig')">
                  <el-select
                    :model-value="settings.config"
                    class="w-full"
                    filterable
                    :loading="switching"
                    :disabled="switching || !!runningVersion?.run"
                    :placeholder="t('none')"
                    @change="selectConfig"
                  >
                    <el-option
                      v-for="item in configs"
                      :key="item.path"
                      :label="item.displayName"
                      :value="item.path"
                    />
                  </el-select>
                </el-descriptions-item>
                <el-descriptions-item :label="t('endpoint')">{{ endpoint }}</el-descriptions-item>
              </el-descriptions>
              <el-button class="mt-3" size="small" @click="copyEndpoint">{{
                t('copyEndpoint')
              }}</el-button>
            </el-popover>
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
  import { MessageError, MessageSuccess } from '@/util/Element'
  import Settings from './Settings.vue'
  import Logs from './Logs.vue'
  import { title, typeFlag } from './Module'
  import { t } from './lang'
  import {
    apiUrl,
    defaultSettings,
    type SaveSnapshot,
    type SettingsSnapshot,
    type StrataConfigFile,
    type StrataDiscovery,
    type StrataSettings
  } from '../shared/settings'

  const { tab, checkVersion } = AppModuleSetup(typeFlag)
  const strataModule = BrewStore().module(typeFlag)
  strataModule.fetchInstalled(true).catch(() => {})
  const runningVersion = computed(() => strataModule.installed.find((item) => item.run))

  const settingsRef = ref()
  const settings = ref<StrataSettings>(defaultSettings())
  const configs = ref<StrataConfigFile[]>([])
  const switching = ref(false)

  const tabs = computed(() => [I18nT('base.service'), t('settingsTitle'), I18nT('base.log')])

  const configName = computed(() => settings.value.config.split(/[\\/]/).pop() ?? '')
  const endpoint = computed(() => apiUrl(settings.value))

  const loadSettings = async () => {
    try {
      const snapshot = await request<SettingsSnapshot>('getSettings')
      settings.value = snapshot.active ?? snapshot.settings
    } catch {}
  }

  const request = async <T,>(method: string, args: unknown[] = []): Promise<T> => {
    const res = await forkTerminalRequest(
      `app-fork:${typeFlag}`,
      [method, ...args],
      t('requestTimeout'),
      60_000
    )
    if (res?.code !== 0) throw new Error(String(res?.msg ?? t('requestFailed')))
    return res.data as T
  }

  const loadConfigs = async () => {
    try {
      const found = await request<StrataDiscovery>('discover')
      configs.value = (found.installs ?? []).flatMap((item) => item.configs)
    } catch {}
  }

  const selectConfig = async (path: string) => {
    if (!path || switching.value) return
    switching.value = true
    try {
      const snapshot = await request<SaveSnapshot>('saveSettings', [
        { ...settings.value, config: path }
      ])
      settings.value = snapshot.settings
      await strataModule.fetchInstalled(true, { fresh: true }).catch(() => {})
      MessageSuccess(t('saved'))
    } catch (error) {
      MessageError(error instanceof Error ? error.message : `${error}`)
    } finally {
      switching.value = false
    }
  }

  const changeTab = async (index: number) => {
    if (index === tab.value) return
    if (tab.value === 1 && !(await settingsRef.value?.canLeave())) return
    tab.value = index
    if (index === 0) await loadSettings()
  }

  watch(
    () => runningVersion.value?.run,
    () => {
      if (tab.value === 0) loadSettings()
    }
  )

  const copyEndpoint = async () => {
    try {
      await navigator.clipboard.writeText(endpoint.value)
      MessageSuccess(I18nT('base.copySuccess'))
    } catch (error) {
      MessageError(error instanceof Error ? error.message : `${error}`)
    }
  }

  let removeGuard: (() => void) | undefined
  onMounted(() => {
    loadSettings()
    loadConfigs()
    removeGuard = router?.beforeEach(async (to: any, from: any) => {
      if (from.path === '/strata' && to.path !== from.path)
        return (await settingsRef.value?.canLeave()) ?? true
      return true
    })
  })
  onUnmounted(() => removeGuard?.())

  checkVersion()
</script>
