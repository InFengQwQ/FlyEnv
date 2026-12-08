<template>
  <div class="soft-index-panel main-right-panel">
    <el-radio-group v-model="tab" class="mt-3">
      <el-radio-button v-for="(label, index) in tabs" :key="index" :value="index" :label="label" />
    </el-radio-group>
    <div class="main-block">
      <Service v-if="tab === 0" :type-flag="typeFlag" :title="title">
        <template v-if="runningVersion" #tool-left>
          <el-tooltip :content="t('openApi')" :show-after="600">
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
        </template>
      </Service>
      <Settings v-else-if="tab === 1" />
      <Logs v-else-if="tab === 2" />
    </div>
  </div>
</template>

<script lang="ts" setup>
  import { computed } from 'vue'
  import { I18nT } from '@lang/index'
  import { AppModuleSetup } from '@/core/Module'
  import { BrewStore } from '@/store/brew'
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
  if (!strataModule.installedFetched) {
    strataModule.fetchInstalled(true).catch()
  }
  const runningVersion = computed(() => strataModule.installed.find((item) => item.run))

  const tabs = computed(() => [I18nT('base.service'), t('settingsTitle'), I18nT('base.log')])

  async function openApi() {
    const res = await forkTerminalRequest(
      `app-fork:${typeFlag}`,
      ['getSettings'],
      t('requestTimeout'),
      30_000
    )
    if (res?.code !== 0) {
      MessageError(res?.msg ?? 'request failed')
      return
    }
    await shell.openExternal(apiUrl(res.data.settings))
  }

  checkVersion()
</script>
