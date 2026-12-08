<template>
  <div class="module-config strata-settings">
    <el-card class="h-full">
      <div v-loading="loading" class="settings-page">
        <el-scrollbar class="settings-scroll">
          <el-form class="settings-form settings-grid" label-position="top" @submit.prevent>
            <el-alert
              v-if="!exists"
              class="settings-span-full settings-alert"
              :title="t('settingsMissing')"
              type="info"
              :closable="false"
            />

            <div class="settings-section">
              <h3 class="settings-section-title">{{ t('launcherSection') }}</h3>
              <p class="settings-hint">{{ t('launcherSectionHint') }}</p>
            </div>

            <el-form-item class="settings-span-full" :label="t('command')">
              <el-input v-model="form.command" :aria-label="t('command')" clearable>
                <template #append>
                  <el-button @click="pickFile('command')">{{ t('browse') }}</el-button>
                </template>
              </el-input>
              <p class="settings-hint">{{ t('commandHelp') }}</p>
            </el-form-item>

            <el-form-item class="settings-span-full" :label="t('cwd')">
              <el-input v-model="form.cwd" :aria-label="t('cwd')" clearable>
                <template #append>
                  <el-button @click="pickDirectory">{{ t('browseDir') }}</el-button>
                </template>
              </el-input>
              <p class="settings-hint">{{ t('cwdHelp') }}</p>
            </el-form-item>

            <el-form-item class="settings-span-full" :label="t('args')">
              <el-input
                v-model="argsText"
                :aria-label="t('args')"
                :placeholder="t('argsHelp')"
                type="textarea"
                :rows="8"
                spellcheck="false"
              />
              <p class="settings-hint">{{ t('placeholderHint') }}</p>
            </el-form-item>

            <el-form-item class="settings-span-full" :label="t('argvPreview')">
              <div class="argv-preview">
                <pre class="settings-argv-value select-text">{{ display }}</pre>
                <div class="settings-button-row mt-2" role="status" aria-live="polite">
                  <el-button size="small" :disabled="!plan.command" @click="copyPlan">
                    {{ copied ? t('copied') : t('copyCommand') }}
                  </el-button>
                </div>
              </div>
            </el-form-item>

            <div class="settings-section">
              <h3 class="settings-section-title">{{ t('modelSection') }}</h3>
              <p class="settings-hint">{{ t('modelSectionHint') }}</p>
            </div>

            <el-form-item :label="t('model')">
              <el-input v-model="form.model" :aria-label="t('model')" clearable>
                <template #append>
                  <el-button @click="pickFile('model')">{{ t('browse') }}</el-button>
                </template>
              </el-input>
              <p class="settings-hint">{{ t('modelHelp') }}</p>
            </el-form-item>

            <el-form-item :label="t('config')">
              <el-input v-model="form.config" :aria-label="t('config')" clearable>
                <template #append>
                  <el-button @click="pickFile('config')">{{ t('browse') }}</el-button>
                </template>
              </el-input>
              <p class="settings-hint">{{ t('configHelp') }}</p>
            </el-form-item>

            <div class="settings-section">
              <h3 class="settings-section-title">{{ t('networkSection') }}</h3>
              <p class="settings-hint">{{ t('networkSectionHint') }}</p>
            </div>

            <el-form-item :label="t('port')">
              <el-input-number
                v-model="form.port"
                :aria-label="t('port')"
                :min="1"
                :max="65535"
                :precision="0"
              />
              <p class="settings-hint">{{ t('portHelp') }}</p>
            </el-form-item>

            <el-form-item :label="t('healthPath')">
              <el-input v-model="form.healthPath" :aria-label="t('healthPath')" clearable />
              <p class="settings-hint">{{ t('healthPathHelp') }}</p>
            </el-form-item>

            <el-form-item :label="t('readyTimeout')">
              <el-input-number
                v-model="form.readyTimeoutSeconds"
                :aria-label="t('readyTimeout')"
                :min="5"
                :max="300"
                :precision="0"
              />
              <p class="settings-hint">{{ t('readyTimeoutHelp') }}</p>
            </el-form-item>

            <el-form-item :label="t('label')">
              <el-input v-model="form.label" :aria-label="t('label')" clearable />
              <p class="settings-hint">{{ t('labelHelp') }}</p>
            </el-form-item>

            <div class="settings-section">
              <h3 class="settings-section-title">{{ t('envSection') }}</h3>
              <p class="settings-hint">{{ t('envSectionHint') }}</p>
            </div>

            <el-form-item class="settings-span-full" :label="t('env')">
              <el-input
                v-model="envText"
                :aria-label="t('env')"
                :aria-invalid="envInvalid.length > 0"
                :aria-describedby="envInvalid.length ? 'strata-env-invalid' : undefined"
                type="textarea"
                :rows="4"
                spellcheck="false"
              />
              <p class="settings-hint">{{ t('envHelp') }}</p>
              <div
                v-if="envInvalid.length"
                id="strata-env-invalid"
                class="settings-invalid"
                role="alert"
              >
                <span>{{ t('invalidEnv') }}</span>
                <ul>
                  <li v-for="line in envInvalid" :key="line">{{ line }}</li>
                </ul>
              </div>
            </el-form-item>

            <div v-if="issues.length" class="settings-span-full" role="status" aria-live="polite">
              <el-alert type="warning" :closable="false" :title="t('validationTitle')">
                <ul class="settings-issue-list">
                  <li v-for="issue in issues" :key="issue">{{ issue }}</li>
                </ul>
              </el-alert>
            </div>

            <div class="settings-probe">
              <el-button :loading="probing" :disabled="saving || probing" @click="probe">
                {{ t('probe') }}
              </el-button>
              <p class="settings-hint">
                <span>{{ t('probeTarget') }}</span>
                <code class="select-text">{{ healthUrlTarget }}</code>
              </p>
              <div class="settings-probe-result" role="status" aria-live="polite">
                <template v-if="probeResult">
                  <el-tag :type="probeResult.ok ? 'success' : 'danger'" size="small">
                    {{ probeResult.ok ? t('probeOk') : t('probeFail') }}
                  </el-tag>
                  <template v-if="probeResult.ok">
                    <p v-if="probeResult.models.length" class="settings-hint">
                      {{ t('models') }}
                    </p>
                    <ul v-if="probeResult.models.length" class="settings-models">
                      <li v-for="model in probeResult.models" :key="model">{{ model }}</li>
                    </ul>
                  </template>
                  <p v-else-if="probeResult.error" class="settings-invalid">
                    {{ probeResult.error }}
                  </p>
                </template>
              </div>
            </div>
          </el-form>
        </el-scrollbar>

        <div class="settings-actions">
          <div class="settings-button-row">
            <el-button :disabled="loading || saving" @click="reload">
              {{ t('reload') }}
            </el-button>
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
  import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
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
    formatEnvText,
    formatInvocation,
    healthUrl,
    invocationPlan,
    normalizeSettings,
    parseArgsText,
    parseEnvText,
    type ProbeResult,
    type SaveSnapshot,
    type SettingsSnapshot,
    type StrataSettings
  } from '../shared/settings'

  const strataModule = BrewStore().module(typeFlag)

  const loading = ref(false)
  const saving = ref(false)
  const probing = ref(false)
  const exists = ref(false)
  const issues = ref<string[]>([])
  const argsText = ref('')
  const envText = ref('')
  const probeResult = ref<ProbeResult>()
  const copied = ref(false)
  const original = ref<StrataSettings>(defaultSettings())
  const loaded = ref(false)
  const runningKey = ref('')

  const form = reactive<StrataSettings>(defaultSettings())

  const rawDraft = computed<StrataSettings>(() => ({
    ...form,
    args: parseArgsText(argsText.value),
    env: parseEnvText(envText.value).env
  }))
  const draft = computed(() => normalizeSettings(rawDraft.value))
  const draftKey = computed(() => JSON.stringify(draft.value))
  const originalKey = computed(() => JSON.stringify(original.value))
  const rawFieldChanged = computed(
    () =>
      rawDraft.value.port !== original.value.port ||
      rawDraft.value.healthPath !== original.value.healthPath ||
      rawDraft.value.readyTimeoutSeconds !== original.value.readyTimeoutSeconds
  )
  const dirty = computed(() => draftKey.value !== originalKey.value || rawFieldChanged.value)
  const envInvalid = computed(() => parseEnvText(envText.value).invalid)
  const plan = computed(() => invocationPlan(draft.value))
  const display = computed(() =>
    formatInvocation(plan.value, window.Server.isWindows ? 'win32' : 'posix')
  )
  const healthUrlTarget = computed(() => healthUrl(draft.value))

  const running = computed(() => strataModule.installed.some((item) => item.run))
  const busy = computed(
    () => strataModule.starting || strataModule.installed.some((item) => item.running)
  )
  const installedVersion = computed(() => strataModule.installed[0])
  const restartRequired = computed(
    () => running.value && !!runningKey.value && runningKey.value !== originalKey.value
  )
  const canSave = computed(
    () =>
      !loading.value &&
      !saving.value &&
      !busy.value &&
      (dirty.value || !exists.value) &&
      !envInvalid.value.length
  )
  const canApply = computed(
    () =>
      !loading.value &&
      !saving.value &&
      !busy.value &&
      !envInvalid.value.length &&
      !issues.value.length
  )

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
    envText.value = formatEnvText(settings.env)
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

  let validationGeneration = 0
  const validate = async () => {
    const generation = ++validationGeneration
    try {
      const result = await request<{ issues: string[] }>('validateSettings', [rawDraft.value])
      if (generation === validationGeneration) issues.value = result.issues ?? []
    } catch (error) {
      if (generation === validationGeneration) issues.value = [message(error)]
    }
  }

  let validationTimer: ReturnType<typeof setTimeout> | undefined
  const scheduleValidation = () => {
    probeResult.value = undefined
    if (validationTimer) clearTimeout(validationTimer)
    validationTimer = setTimeout(() => {
      validationTimer = undefined
      validate().catch(() => {})
    }, 300)
  }
  // The fork validates the draft that is sent, so every raw field edit has to
  // revalidate; watching the normalized key would miss a health path that
  // normalization replaces and would keep a stale issue in the alert.
  watch(rawDraft, scheduleValidation)

  const load = async () => {
    loading.value = true
    try {
      const snapshot = await request<SettingsSnapshot>('getSettings')
      applySnapshot(snapshot)
      probeResult.value = undefined
      await validate()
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
    if (envInvalid.value.length) {
      MessageError(`${t('invalidEnv')} ${envInvalid.value.join(', ')}`)
      return false
    }
    saving.value = true
    try {
      await persist()
      await validate()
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

  const confirmDiscard = async (): Promise<boolean> => {
    if (!dirty.value) return true
    try {
      await ElMessageBox.confirm(t('discardConfirm'), t('settingsTitle'), {
        confirmButtonText: t('discard'),
        cancelButtonText: I18nT('base.cancel'),
        type: 'warning'
      })
      return true
    } catch {
      return false
    }
  }

  const reload = async () => {
    if (!(await confirmDiscard())) return
    await load()
  }

  const discard = async () => {
    if (!(await confirmDiscard())) return
    apply(original.value)
    probeResult.value = undefined
    await validate()
  }

  const refreshInstalled = async () => {
    const fetched = await strataModule.fetchInstalled(true, { fresh: true })
    if (!fetched) throw new Error(t('requestFailed'))
  }

  const saveAndRun = async () => {
    // save() reports the failure and leaves the service untouched; a draft that
    // cannot be saved must never be started with.
    if (!(await save(false))) return
    if (issues.value.length) {
      MessageError(issues.value.join('\n'))
      return
    }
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

  const probe = async () => {
    probing.value = true
    probeResult.value = undefined
    const target = draftKey.value
    try {
      const result = await request<ProbeResult>('probe', [draft.value])
      if (target === draftKey.value) probeResult.value = result
    } catch (error) {
      if (target === draftKey.value) {
        probeResult.value = { ok: false, models: [], error: message(error) }
      }
    } finally {
      probing.value = false
    }
  }

  let copiedTimer: ReturnType<typeof setTimeout> | undefined
  const copyPlan = async () => {
    if (!plan.value.command) return
    try {
      await navigator.clipboard.writeText(display.value)
      copied.value = true
      if (copiedTimer) clearTimeout(copiedTimer)
      copiedTimer = setTimeout(() => {
        copied.value = false
        copiedTimer = undefined
      }, 2000)
    } catch (error) {
      MessageError(message(error))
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
      await validate()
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

  onMounted(load)
  onUnmounted(() => {
    if (validationTimer) clearTimeout(validationTimer)
    if (copiedTimer) clearTimeout(copiedTimer)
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
    margin-bottom: 20px;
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
  .strata-settings .settings-form .el-input-number,
  .strata-settings .settings-form .el-textarea {
    box-sizing: border-box;
    width: 100%;
    max-width: 100%;
  }

  .strata-settings .settings-section {
    grid-column: 1 / -1;
    margin: 8px 0 16px;
    padding-top: 16px;
    border-top: 1px solid var(--el-border-color-lighter);
  }

  .strata-settings .settings-section-title {
    margin: 0;
    font-size: 14px;
    font-weight: 600;
    line-height: 1.5;
  }

  .strata-settings .settings-hint {
    margin: 6px 0 0;
    color: var(--el-text-color-secondary);
    font-size: 12px;
    line-height: 1.7;
    overflow-wrap: anywhere;
  }

  .strata-settings .settings-alert {
    margin-bottom: 16px;
  }

  .strata-settings .argv-preview {
    box-sizing: border-box;
    width: 100%;
    padding: 12px;
    border-radius: 6px;
    background: var(--el-fill-color-light);
  }

  .strata-settings .settings-argv-value {
    min-width: 0;
    margin: 0;
    font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
    font-size: 12px;
    line-height: 1.7;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
    user-select: text;
  }

  .strata-settings .settings-invalid {
    margin: 8px 0 0;
    color: var(--el-color-danger);
    font-size: 12px;
    line-height: 1.7;
    overflow-wrap: anywhere;
  }

  .strata-settings .settings-invalid ul,
  .strata-settings .settings-issue-list {
    margin: 4px 0 0;
    padding-left: 18px;
    list-style: disc;
  }

  .strata-settings .settings-issue-list {
    font-size: 12px;
    line-height: 1.7;
    overflow-wrap: anywhere;
  }

  .strata-settings .settings-probe {
    grid-column: 1 / -1;
    margin: 8px 0 24px;
    padding: 16px;
    border: 1px solid var(--el-border-color-lighter);
    border-radius: 6px;
  }

  .strata-settings .settings-probe-result {
    margin-top: 8px;
    font-size: 12px;
    line-height: 1.7;
    overflow-wrap: anywhere;
  }

  .strata-settings .settings-models {
    margin: 4px 0 0;
    padding-left: 18px;
    list-style: disc;
    font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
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
    background: var(--el-bg-color);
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

  .strata-settings .settings-button-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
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
  }
</style>
