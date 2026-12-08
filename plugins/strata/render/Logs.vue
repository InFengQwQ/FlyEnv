<template>
  <div class="module-config">
    <el-card>
      <el-radio-group v-model="logName" class="mb-3">
        <el-radio-button :value="OUT_LOG">{{ t('stdout') }}</el-radio-button>
        <el-radio-button :value="ERR_LOG">{{ t('stderr') }}</el-radio-button>
      </el-radio-group>
      <LogVM :key="logRevision" ref="log" :log-file="filepath" />
      <template #footer>
        <ToolVM :log="log" />
      </template>
    </el-card>
  </div>
</template>

<script lang="ts" setup>
  import { computed, ref, watch } from 'vue'
  import LogVM from '@/components/Log/index.vue'
  import ToolVM from '@/components/Log/tool.vue'
  import { BrewStore } from '@/store/brew'
  import { join } from '@/util/path-browserify'
  import { typeFlag } from './Module'
  import { t } from './lang'

  const OUT_LOG = 'strata-out.log'
  const ERR_LOG = 'strata-error.log'

  const log = ref()
  const logName = ref(OUT_LOG)
  const logRevision = ref(0)
  const filepath = computed(() => join(window.Server.BaseDir!, 'strata', 'logs', logName.value))
  const strataModule = BrewStore().module(typeFlag)

  watch(
    () => strataModule.installed.some((version) => version.running),
    (busy) => {
      if (!busy) logRevision.value++
    }
  )
</script>
