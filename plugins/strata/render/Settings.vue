<template>
  <div class="module-config strata-settings">
    <el-card class="h-full">
      <div v-loading="loading" class="settings-page">
        <el-scrollbar class="settings-scroll">
          <el-form class="settings-form settings-grid" label-position="top" @submit.prevent>
            <el-form-item :label="t('host')">
              <el-input v-model="form.host" />
              <p class="settings-hint">{{ t('hostHelp') }}</p>
            </el-form-item>

            <el-form-item :label="t('port')">
              <el-input-number v-model="form.port" :min="1" :max="65535" />
            </el-form-item>

            <el-form-item class="settings-span-full" :label="t('config')">
              <div class="settings-button-row">
                <el-select
                  v-model="form.config"
                  class="settings-grow"
                  filterable
                  allow-create
                  default-first-option
                  @change="onConfigChange"
                >
                  <el-option-group
                    v-for="group in configGroups"
                    :key="group.install"
                    :label="group.install"
                  >
                    <el-option
                      v-for="item in group.configs"
                      :key="item.path"
                      :label="item.displayName"
                      :value="item.path"
                    />
                  </el-option-group>
                </el-select>
                <el-button :loading="discovering" @click="discover">{{ t('rescan') }}</el-button>
                <el-button @click="pickConfig">{{ t('browse') }}</el-button>
              </div>
              <p class="settings-hint">{{ t('configHelp') }}</p>
            </el-form-item>

            <div class="settings-span-full mt-6">
              <el-divider content-position="left">{{ t('extraArguments') }}</el-divider>
              <el-input
                v-model="argsText"
                type="textarea"
                :rows="5"
                spellcheck="false"
                placeholder="--no-mmap"
              />
              <p class="settings-hint">{{ t('extraHint') }}</p>
            </div>

            <div class="settings-span-full mt-5">
              <div class="flex flex-wrap items-center gap-2">
                <el-button :loading="checking" @click="check">{{ t('check') }}</el-button>
              </div>
              <p v-for="issue in checkIssues" :key="issue" class="mt-2 break-words text-sm">
                {{ issue }}
              </p>
              <el-collapse v-model="previewExpanded" class="mt-3">
                <el-collapse-item name="command" :title="t('preview')">
                  <p class="mt-3 break-all text-xs">cwd: {{ plan.cwd }} · {{ platform }}</p>
                  <pre class="mt-3 overflow-auto whitespace-pre-wrap break-all text-xs">{{
                    display
                  }}</pre>
                  <el-button
                    class="mt-2"
                    size="small"
                    :disabled="!plan.command"
                    @click="copyPlan"
                  >
                    {{ t('copyCommand') }}
                  </el-button>
                  <details class="mt-3">
                    <summary>{{ t('argList') }}</summary>
                    <pre class="mt-2 overflow-auto whitespace-pre-wrap break-all text-xs">{{
                      argList
                    }}</pre>
                  </details>
                </el-collapse-item>
              </el-collapse>
            </div>
          </el-form>
        </el-scrollbar>

        <div class="settings-actions">
          <div class="settings-button-row">
            <el-button :disabled="loading || saving || !dirty" @click="discard">
              {{ t('discard') }}
            </el-button>
          </div>
          <div class="settings-run-hint" role="status" aria-live="polite">
            <span v-if="busy">{{ I18nT('service.sidebarSwitch.busy') }}</span>
            <span v-if="restartRequired">{{ t('restartRequired') }}</span>
          </div>
          <div class="settings-button-row">
            <el-button :disabled="!canSave" :loading="saving" @click="save()">
              {{ t('save') }}
            </el-button>
            <el-button
              v-if="installedVersion"
              :disabled="!canApply"
              :loading="saving"
              @click="saveAndRun"
            >
              {{ running ? t('saveAndRestart') : t('saveAndStart') }}
            </el-button>
          </div>
        </div>
      </div>
    </el-card>
  </div>
</template>

<script lang="ts" setup>
  import { computed, onMounted, reactive, ref, watch } from 'vue'
  import { ElMessageBox } from 'element-plus'
  import { I18nT } from '@lang/index'
  import { BrewStore } from '@/store/brew'
  import { forkTerminalRequest } from '@/util/ForkTerminalRequest'
  import { dialog } from '@/util/NodeFn'
  import { MessageError, MessageSuccess } from '@/util/Element'
  import { typeFlag } from './Module'
  import { t } from './lang'
  import {
    defaultSettings,
    formatArgsText,
    formatInvocation,
    invocationPlan,
    normalizeSettings,
    parseArgsText,
    type ResolvedConfig,
    type SaveSnapshot,
    type SettingsSnapshot,
    type StrataConfigFile,
    type StrataDiscovery,
    type StrataInstall,
    type StrataSettings
  } from '../shared/settings'

  interface ConfigGroup {
    install: string
    configs: StrataConfigFile[]
  }

  const strataModule = BrewStore().module(typeFlag)

  const loading = ref(false)
  const saving = ref(false)
  const exists = ref(false)
  const argsText = ref('')
  const original = ref<StrataSettings>(defaultSettings())
  const loaded = ref(false)
  const runningKey = ref('')
  const installs = ref<StrataInstall[]>([])
  const discovering = ref(false)
  const checking = ref(false)
  const checkIssues = ref<string[]>([])
  const previewExpanded = ref<string[]>([])

  const form = reactive<StrataSettings>(defaultSettings())

  const rawDraft = computed<StrataSettings>(() => ({
    ...form,
    args: parseArgsText(argsText.value)
  }))
  const draft = computed(() => normalizeSettings(rawDraft.value))
  const draftKey = computed(() => JSON.stringify(draft.value))
  const originalKey = computed(() => JSON.stringify(original.value))
  // Normalization clamps an out-of-range port to the default, so the raw value has
  // to be compared as well; otherwise a draft of "0" would not count as dirty.
  const rawFieldChanged = computed(() => rawDraft.value.port !== original.value.port)
  const dirty = computed(() => draftKey.value !== originalKey.value || rawFieldChanged.value)
  const plan = computed(() => invocationPlan(draft.value))
  const display = computed(() =>
    formatInvocation(plan.value, window.Server.isWindows ? 'win32' : 'posix')
  )
  const platform = computed(() => (window.Server.isWindows ? 'PowerShell' : 'POSIX shell'))
  const argList = computed(() => JSON.stringify(plan.value.args, null, 2))

  const configGroups = computed<ConfigGroup[]>(() =>
    installs.value
      .filter((item) => item.configs.length)
      .map((item) => ({ install: item.dir, configs: item.configs }))
  )
  const configOptions = computed<StrataConfigFile[]>(() =>
    installs.value.flatMap((item) => item.configs)
  )

  const running = computed(() => strataModule.installed.some((item) => item.run))
  const busy = computed(
    () => strataModule.starting || strataModule.installed.some((item) => item.running)
  )
  const installedVersion = computed(() => strataModule.installed[0])
  const restartRequired = computed(
    () => running.value && !!runningKey.value && runningKey.value !== originalKey.value
  )
  const canSave = computed(
    () => !loading.value && !saving.value && !busy.value && (dirty.value || !exists.value)
  )
  const canApply = computed(() => !loading.value && !saving.value && !busy.value)

  const message = (error: unknown) => (error instanceof Error ? error.message : `${error}`)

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

  const apply = (settings: StrataSettings) => {
    Object.assign(form, settings)
    argsText.value = formatArgsText(settings.args)
  }

  const applySnapshot = (snapshot: SettingsSnapshot) => {
    // A deleted settings file should not hide the live configuration: prefill the
    // form from the snapshot so it can be inspected and saved again.
    const applied = !snapshot.exists && snapshot.active ? snapshot.active : snapshot.settings
    apply(applied)
    original.value = applied
    exists.value = snapshot.exists
    loaded.value = true
    if (running.value) {
      runningKey.value = snapshot.active
        ? JSON.stringify(snapshot.active)
        : runningKey.value || originalKey.value
    }
  }

  const discover = async () => {
    discovering.value = true
    try {
      const found = await request<StrataDiscovery>('discover')
      installs.value = found.installs ?? []
    } catch (error) {
      MessageError(message(error))
    } finally {
      discovering.value = false
    }
  }

  const resetCheck = () => {
    checkIssues.value = []
  }

  /** The config path decides the install; the launcher and cwd follow from it. */const onConfigChange = async (path: string) => {
    resetCheck()
    if (!path) return
    const found = configOptions.value.find((item) => item.path === path)
    if (found) {
      const install = installs.value.find((item) => item.dir === found.install)
      form.install = found.install
      form.cwd = found.install
      form.command = install?.python ?? ''
      return
    }
    try {
      const resolved = await request<ResolvedConfig>('resolveConfig', [path])
      form.install = resolved.install
      form.cwd = resolved.cwd
      form.command = resolved.command
    } catch (error) {
      MessageError(message(error))
    }
  }

  const check = async () => {
    checking.value = true
    checkIssues.value = []
    try {
      const result = await request<{ ok: boolean; issues: string[] }>('check', [draft.value])
      checkIssues.value = result.issues ?? []
    } catch (error) {
      checkIssues.value = [message(error)]
    } finally {
      checking.value = false
    }
  }

  const load = async () => {
    loading.value = true
    try {
      const snapshot = await request<SettingsSnapshot>('getSettings')
      applySnapshot(snapshot)
    } catch (error) {
      MessageError(message(error))
    } finally {
      loading.value = false
    }
  }

  const persist = async () => {
    const snapshot = await request<SaveSnapshot>('saveSettings', [rawDraft.value])
    applySnapshot(snapshot)
  }

  const save = async (notify = true): Promise<boolean> => {
    saving.value = true
    try {
      await persist()
      // Rebuild the service row from the saved settings; a plain save otherwise
      // leaves the old label/command on the Service tab, aside and tray.
      await refreshInstalled().catch(() => {})
      if (notify) MessageSuccess(t('saved'))
      return true
    } catch (error) {
      MessageError(message(error))
      return false
    } finally {
      saving.value = false
    }
  }

  const discard = () => {
    apply(original.value)
  }

  const refreshInstalled = async () => {
    const fetched = await strataModule.fetchInstalled(true, { fresh: true })
    if (!fetched) throw new Error(t('requestFailed'))
  }

  const saveAndRun = async () => {
    // save() reports the failure and leaves the service untouched; a draft that
    // cannot be saved must never be started with.
    if (!(await save(false))) return
    saving.value = true
    try {
      const active = strataModule.installed.find((item) => item.run)
      if (active) {
        const stopped = await active.stop()
        if (stopped !== true) {
          throw new Error(typeof stopped === 'string' ? stopped : t('requestFailed'))
        }
        // The running row still carries the old launcher; refresh so the start
        // uses the settings that were just saved. A failed refresh must not leave
        // a successfully stopped service down, so the row stays valid either way.
        await refreshInstalled().catch(() => {})
      }
      const target = strataModule.installed[0]
      if (!target) throw new Error(t('requestFailed'))
      const started = await target.start()
      if (started !== true) {
        throw new Error(typeof started === 'string' ? started : t('requestFailed'))
      }
      // The service is already up; a failed refresh must not report the start as failed.
      runningKey.value = originalKey.value
      await refreshInstalled().catch(() => {})
      MessageSuccess(t('saved'))
    } catch (error) {
      MessageError(message(error))
    } finally {
      saving.value = false
    }
  }

  const copyPlan = async () => {
    if (!plan.value.command) return
    try {
      await navigator.clipboard.writeText(display.value)
    } catch (error) {
      MessageError(message(error))
    }
  }

  const pickConfig = async () => {
    const result = await dialog.showOpenDialog({
      properties: ['openFile', 'showHiddenFiles'],
      defaultPath: form.config || undefined,
      filters: [{ name: 'JSON', extensions: ['json'] }]
    })
    if (result.canceled || !result.filePaths[0]) return
    form.config = result.filePaths[0]
    await onConfigChange(form.config)
  }

  const canLeave = async (): Promise<boolean> => {
    if (!dirty.value) return true
    try {
      await ElMessageBox.confirm(t('unsaved'), t('settingsTitle'), {
        confirmButtonText: t('save'),
        cancelButtonText: t('discard'),
        distinguishCancelAndClose: true,
        type: 'warning'
      })
    } catch (action) {
      if (action !== 'cancel') return false
      apply(original.value)
      return true
    }
    return save()
  }

  const refreshRunningKey = async () => {
    const snapshot = await request<SettingsSnapshot>('getSettings')
    runningKey.value = snapshot.active ? JSON.stringify(snapshot.active) : originalKey.value
  }

  watch(running, (value) => {
    if (!value) {
      runningKey.value = ''
      return
    }
    if (!loaded.value) return
    // On failure keep the previous key: claiming saved == running would hide a
    // restart that the live process still needs.
    refreshRunningKey().catch(() => {})
  })

  onMounted(async () => {
    await load()
    await discover()
  })

  defineExpose({ canLeave })
</script>

<style>
  .strata-settings .settings-page {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
  }

  .strata-settings .settings-scroll {
    container-type: inline-size;
    flex: 1;
    min-height: 0;
  }

  .strata-settings .settings-form {
    box-sizing: border-box;
    width: 100%;
    max-width: 880px;
    padding: 24px;
  }

  .strata-settings .settings-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    column-gap: 24px;
    align-items: start;
  }

  .strata-settings .settings-grid > * {
    min-width: 0;
  }

  .strata-settings .settings-span-full {
    grid-column: 1 / -1;
  }

  @container (max-width: 640px) {
    .strata-settings .settings-grid {
      grid-template-columns: minmax(0, 1fr);
    }
  }

  .strata-settings .settings-form .el-form-item {
    margin-bottom: 24px;
  }

  .strata-settings .settings-form .el-form-item__label {
    box-sizing: border-box;
    width: 100%;
    height: auto;
    min-height: 24px;
    margin-bottom: 8px;
    padding: 0;
    font-weight: 500;
    line-height: 1.5;
  }

  .strata-settings .settings-form .el-form-item__content {
    display: block;
    min-width: 0;
    line-height: 1.5;
  }

  .strata-settings .settings-form .el-input,
  .strata-settings .settings-form .el-select,
  .strata-settings .settings-form .el-input-number,
  .strata-settings .settings-form .el-textarea {
    box-sizing: border-box;
    width: 100%;
    max-width: 100%;
  }

  .strata-settings .settings-control-row,
  .strata-settings .settings-button-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  .strata-settings .settings-hint {
    margin: 8px 0 0;
    color: var(--el-text-color-secondary);
    font-size: 12px;
    line-height: 1.7;
    overflow-wrap: anywhere;
  }

  .strata-settings .settings-actions {
    display: flex;
    flex: 0 0 auto;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 16px 24px;
    border-top: 1px solid var(--el-border-color-lighter);
  }

  .strata-settings .settings-run-hint {
    display: flex;
    flex: 1 1 240px;
    flex-direction: column;
    gap: 4px;
    color: var(--el-text-color-secondary);
    font-size: 12px;
    line-height: 1.6;
  }

  .strata-settings .settings-grow {
    flex: 1 1 320px;
  }

  .strata-settings .settings-button-row .el-button + .el-button {
    margin-left: 0;
  }

  @media (max-width: 640px) {
    .strata-settings .settings-form {
      padding: 16px;
    }

    .strata-settings .settings-actions {
      padding: 12px 16px;
    }

    .strata-settings .settings-actions > .settings-button-row {
      flex: 1 1 100%;
    }
  }
</style>
