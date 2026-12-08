<template>
  <div class="module-config">
    <el-card>
      <template #header>
        <el-radio-group v-model="logFile">
          <el-radio-button
            v-for="file in files"
            :key="file.path"
            :label="fileLabel(file.name)"
            :value="file.path"
          />
        </el-radio-group>
      </template>
      <LogVM ref="log" :key="runState" :log-file="logFile" class="h-full overflow-hidden" />
      <template #footer>
        <ToolVM :log="log" />
      </template>
    </el-card>
  </div>
</template>

<script lang="ts" setup>
  import { computed, onUnmounted, ref, watch } from 'vue'
  import LogVM from '@/components/Log/index.vue'
  import ToolVM from '@/components/Log/tool.vue'
  import { BrewStore } from '@/store/brew'
  import { forkTerminalRequest } from '@/util/ForkTerminalRequest'
  import { typeFlag } from './Module'
  import { t } from './lang'

  interface LogFile {
    name: string
    path: string
    exists: boolean
  }

  const log = ref()
  const files = ref<LogFile[]>([])
  const logFile = ref('')
  const strataModule = BrewStore().module(typeFlag)
  const runState = computed(() => strataModule.installed.map((item) => !!item.run).join(','))
  let generation = 0

  const fileLabel = (name: string) => (name === 'stdout' || name === 'stderr' ? t(name) : name)

  const loadFiles = async () => {
    const current = ++generation
    const res = await forkTerminalRequest(
      `app-fork:${typeFlag}`,
      ['listLogFiles'],
      t('requestTimeout'),
      30_000
    ).catch(() => undefined)
    if (current !== generation || res?.code !== 0) return
    const selected = logFile.value
    files.value = res.data as LogFile[]
    logFile.value =
      files.value.find((file) => file.path === selected)?.path ??
      files.value.find((file) => file.name === 'stderr' && file.exists)?.path ??
      files.value.find((file) => file.exists)?.path ??
      files.value[0]?.path ??
      ''
  }

  watch(runState, loadFiles, { immediate: true })
  onUnmounted(() => {
    generation++
  })
</script>
