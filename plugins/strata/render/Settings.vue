<template>
  <div class="module-config">
    <el-card v-loading="loading">
      <template #header>
        <div class="flex items-center justify-between gap-3">
          <span>{{ t('settingsTitle') }}</span>
          <div class="flex gap-2">
            <el-button :disabled="loading || saving" @click="load">{{ t('reload') }}</el-button>
            <el-button type="primary" :loading="saving" :disabled="loading" @click="save">
              {{ t('save') }}
            </el-button>
          </div>
        </div>
      </template>

      <el-alert
        v-if="!exists"
        :title="t('settingsMissing')"
        type="info"
        :closable="false"
        class="mb-3"
      />

      <el-form label-position="left" label-width="170px">
        <el-form-item :label="t('command')">
          <el-input v-model="form.command" :placeholder="t('commandHelp')" clearable>
            <template #append>
              <el-button @click="pickFile('command')">{{ t('browse') }}</el-button>
            </template>
          </el-input>
        </el-form-item>

        <el-form-item :label="t('cwd')">
          <el-input v-model="form.cwd" :placeholder="t('cwdHelp')" clearable>
            <template #append>
              <el-button @click="pickDirectory">{{ t('browseDir') }}</el-button>
            </template>
          </el-input>
        </el-form-item>

        <el-form-item :label="t('args')">
          <el-input
            v-model="argsText"
            type="textarea"
            :rows="8"
            :placeholder="t('argsHelp')"
            spellcheck="false"
          />
        </el-form-item>

        <el-form-item :label="t('commandPreview')">
          <pre class="command-preview">{{ preview }}</pre>
        </el-form-item>

        <el-form-item :label="t('port')">
          <el-input-number v-model="form.port" :min="1" :max="65535" :precision="0" />
        </el-form-item>

        <el-form-item :label="t('model')">
          <el-input v-model="form.model" :placeholder="t('modelHelp')" clearable>
            <template #append>
              <el-button @click="pickFile('model')">{{ t('browse') }}</el-button>
            </template>
          </el-input>
        </el-form-item>

        <el-form-item :label="t('config')">
          <el-input v-model="form.config" :placeholder="t('configHelp')" clearable>
            <template #append>
              <el-button @click="pickFile('config')">{{ t('browse') }}</el-button>
            </template>
          </el-input>
        </el-form-item>

        <el-form-item :label="t('env')">
          <el-input
            v-model="envText"
            type="textarea"
            :rows="3"
            :placeholder="t('envHelp')"
            spellcheck="false"
          />
        </el-form-item>

        <el-form-item :label="t('healthPath')">
          <el-input v-model="form.healthPath" :placeholder="t('healthPathHelp')" clearable />
        </el-form-item>

        <el-form-item :label="t('readyTimeout')">
          <el-input-number v-model="form.readyTimeoutSeconds" :min="5" :max="300" :precision="0" />
        </el-form-item>

        <el-form-item :label="t('label')">
          <el-input v-model="form.label" clearable />
        </el-form-item>
      </el-form>

      <el-alert v-if="issues.length" type="warning" :closable="false" class="mb-3">
        <template #title>{{ t('issues') }}</template>
        <ul class="pl-5">
          <li v-for="issue in issues" :key="issue">{{ issue }}</li>
        </ul>
      </el-alert>

      <div class="flex flex-wrap items-center gap-3">
        <el-button :loading="probing" @click="probe">{{ t('probe') }}</el-button>
        <span v-if="probeResult">
          <el-tag :type="probeResult.ok ? 'success' : 'info'" size="small">
            {{ probeResult.ok ? t('probeOk') : t('probeFail') }}
          </el-tag>
          <code class="ml-2 select-text">{{ probeResult.endpoint }}</code>
          <span v-if="probeResult.ok && probeResult.models.length" class="ml-2">
            {{ probeResult.models.join(', ') }}
          </span>
          <span v-else-if="probeResult.error" class="ml-2 text-xs">{{ probeResult.error }}</span>
        </span>
      </div>
    </el-card>
  </div>
</template>

<script lang="ts" setup>
  import { computed, onMounted, reactive, ref } from 'vue'
  import { forkTerminalRequest } from '@/util/ForkTerminalRequest'
  import { dialog } from '@/util/NodeFn'
  import { MessageError, MessageSuccess } from '@/util/Element'
  import { BrewStore } from '@/store/brew'
  import { typeFlag } from './Module'
  import { t } from './lang'
  import {
    buildArgs,
    formatArgsText,
    formatEnvText,
    normalizeSettings,
    parseArgsText,
    parseEnvText,
    type StrataSettings
  } from '../shared/settings'

  interface SettingsSnapshot {
    settings: StrataSettings
    exists: boolean
  }

  interface ProbeResult {
    ok: boolean
    endpoint: string
    models: string[]
    error?: string
  }

  const loading = ref(false)
  const saving = ref(false)
  const probing = ref(false)
  const exists = ref(false)
  const issues = ref<string[]>([])
  const argsText = ref('')
  const envText = ref('')
  const probeResult = ref<ProbeResult>()

  const form = reactive<StrataSettings>(normalizeSettings({}))

  const draft = (): StrataSettings =>
    normalizeSettings({
      ...form,
      args: parseArgsText(argsText.value),
      env: parseEnvText(envText.value).env
    })

  const quote = (value: string) => (/[\s"]/.test(value) ? `"${value.replace(/"/g, '\\"')}"` : value)

  const preview = computed(() => {
    const settings = draft()
    return [settings.command, ...buildArgs(settings)].filter(Boolean).map(quote).join(' ')
  })

  const request = async <T,>(method: string, args: unknown[] = []): Promise<T> => {
    const res = await forkTerminalRequest(
      `app-fork:${typeFlag}`,
      [method, ...args],
      t('requestTimeout'),
      60_000
    )
    if (res?.code !== 0) throw new Error(String(res?.msg ?? 'request failed'))
    return res.data as T
  }

  const apply = (settings: StrataSettings) => {
    Object.assign(form, settings)
    argsText.value = formatArgsText(settings.args)
    envText.value = formatEnvText(settings.env)
  }

  const validate = async () => {
    try {
      issues.value = (await request<{ issues: string[] }>('validateSettings')).issues
    } catch (error) {
      issues.value = [error instanceof Error ? error.message : String(error)]
    }
  }

  const load = async () => {
    loading.value = true
    try {
      const snapshot = await request<SettingsSnapshot>('getSettings')
      apply(snapshot.settings)
      exists.value = snapshot.exists
      await validate()
    } catch (error) {
      MessageError(error instanceof Error ? error.message : String(error))
    } finally {
      loading.value = false
    }
  }

  const save = async () => {
    const invalid = parseEnvText(envText.value).invalid
    if (invalid.length) {
      MessageError(`${t('invalidEnv')}\n${invalid.join('\n')}`)
      return
    }
    saving.value = true
    try {
      const snapshot = await request<SettingsSnapshot>('saveSettings', [draft()])
      apply(snapshot.settings)
      exists.value = snapshot.exists
      const strataModule = BrewStore().module(typeFlag)
      if (strataModule.fetchInstalleding) await strataModule.fetchInstalled(true)
      strataModule.installedFetched = false
      await strataModule.fetchInstalled(true).catch(() => {})
      await validate()
      MessageSuccess(t('saved'))
    } catch (error) {
      MessageError(error instanceof Error ? error.message : String(error))
    } finally {
      saving.value = false
    }
  }

  const probe = async () => {
    probing.value = true
    probeResult.value = undefined
    try {
      probeResult.value = await request<ProbeResult>('probe', [draft()])
    } catch (error) {
      probeResult.value = {
        ok: false,
        endpoint: '',
        models: [],
        error: error instanceof Error ? error.message : String(error)
      }
    } finally {
      probing.value = false
    }
  }

  const pickFile = async (field: 'command' | 'model' | 'config') => {
    const result = await dialog.showOpenDialog({
      properties: ['openFile', 'showHiddenFiles']
    })
    if (!result.canceled && result.filePaths[0]) form[field] = result.filePaths[0]
  }

  const pickDirectory = async () => {
    const result = await dialog.showOpenDialog({
      properties: ['openDirectory', 'createDirectory', 'showHiddenFiles']
    })
    if (!result.canceled && result.filePaths[0]) form.cwd = result.filePaths[0]
  }

  onMounted(load)
</script>

<style scoped>
  .command-preview {
    width: 100%;
    margin: 0;
    padding: 8px 12px;
    border-radius: 6px;
    background: var(--el-fill-color-light);
    font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
    font-size: 12px;
    line-height: 1.5;
    white-space: pre-wrap;
    word-break: break-all;
    user-select: text;
  }
</style>
