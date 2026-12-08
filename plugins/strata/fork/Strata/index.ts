import { existsSync, readFileSync } from 'node:fs'
import { mkdir, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { connect } from 'node:net'
import { dirname, join } from 'node:path'
import axios from 'axios'
import { Base } from '@fork/module/Base'
import { AppLog, waitTime } from '@fork/Fn'
import { serviceStartSpawn } from '@fork/util/ServiceStart'
import { ForkPromise } from '@shared/ForkPromise'
import { ProcessOwnedPidsByPid } from '@shared/Process'
import { StopProcessListFetch } from '@shared/StopProcessList'
import type { SoftInstalled } from '@shared/app'
import {
  apiUrl,
  buildArgs,
  defaultSettings,
  healthUrl,
  normalizeSettings,
  ownershipMarkers,
  settingsIssues,
  type SettingsIssue,
  type StrataSettings
} from '../../shared/settings'
import { t } from '../lang'

interface LaunchState {
  pid: string
  markers: string[]
}

interface SettingsSnapshot {
  settings: StrataSettings
  path: string
  exists: boolean
}

interface ProbeResult {
  ok: boolean
  endpoint: string
  models: string[]
  error?: string
}

const issueText = (issue: SettingsIssue): string => {
  const detail = issue.detail ? ` ${issue.detail}` : ''
  return `${t(issue.code)}${detail}`
}

class Strata extends Base {
  constructor() {
    super()
    this.type = 'strata'
  }

  private get dataDir() {
    return join(global.Server.BaseDir!, 'strata')
  }

  private get settingsPath() {
    return join(this.dataDir, 'settings.json')
  }

  private get pidFile() {
    return join(this.dataDir, 'strata.pid')
  }

  private get launchStatePath() {
    return join(this.dataDir, 'launch.json')
  }

  private get logDir() {
    return join(this.dataDir, 'logs')
  }

  private get stdoutPath() {
    return join(this.logDir, 'strata-out.log')
  }

  private get stderrPath() {
    return join(this.logDir, 'strata-error.log')
  }

  private async readSettings(): Promise<StrataSettings> {
    try {
      return normalizeSettings(JSON.parse(await readFile(this.settingsPath, 'utf8')))
    } catch {
      return defaultSettings()
    }
  }

  private readLaunchState(): LaunchState | undefined {
    try {
      const parsed = JSON.parse(readFileSync(this.launchStatePath, 'utf8')) as Partial<LaunchState>
      const pid = `${parsed?.pid ?? ''}`.trim()
      const markers = Array.isArray(parsed?.markers)
        ? parsed.markers
            .filter((marker): marker is string => typeof marker === 'string')
            .map((marker) => marker.trim())
            .filter(Boolean)
        : []
      return pid && markers.length ? { pid, markers } : undefined
    } catch {
      return undefined
    }
  }

  private async writeLaunchState(state: LaunchState): Promise<void> {
    await mkdir(this.dataDir, { recursive: true })
    const stage = `${this.launchStatePath}.tmp`
    await writeFile(stage, JSON.stringify(state, null, 2) + '\n')
    await rename(stage, this.launchStatePath)
  }

  private validate(settings: StrataSettings): string[] {
    const messages = settingsIssues(settings).map(issueText)
    if (settings.command && !existsSync(settings.command)) {
      messages.push(`${t('commandNotFound')} ${settings.command}`)
    }
    if (settings.cwd && !existsSync(settings.cwd)) {
      messages.push(`${t('cwdNotFound')} ${settings.cwd}`)
    }
    if (settings.config && !existsSync(settings.config)) {
      messages.push(`${t('configNotFound')} ${settings.config}`)
    }
    if (settings.model && !existsSync(settings.model)) {
      messages.push(`${t('modelNotFound')} ${settings.model}`)
    }
    return messages
  }

  private async fetchModels(settings: StrataSettings): Promise<string[]> {
    const response = await axios.get(healthUrl(settings), {
      timeout: 2_000,
      proxy: false,
      validateStatus: (status) => status >= 200 && status < 300
    })
    const payload = response.data as { data?: Array<{ id?: unknown }> }
    if (!Array.isArray(payload?.data)) return []
    return payload.data.map((item) => `${item?.id ?? ''}`).filter(Boolean)
  }

  private portInUse(port: number): Promise<boolean> {
    return new Promise((resolve) => {
      const socket = connect({ host: '127.0.0.1', port })
      const finish = (value: boolean) => {
        socket.removeAllListeners()
        socket.destroy()
        resolve(value)
      }
      socket.setTimeout(600)
      socket.once('connect', () => finish(true))
      socket.once('timeout', () => finish(false))
      socket.once('error', () => finish(false))
    })
  }

  private isAlive(pid: string): boolean {
    const value = Number(pid)
    if (!Number.isInteger(value) || value <= 0) return false
    try {
      process.kill(value, 0)
      return true
    } catch (error) {
      return (error as NodeJS.ErrnoException)?.code === 'EPERM'
    }
  }

  private async logTail(file: string, maxBytes = 8192): Promise<string> {
    try {
      const info = await stat(file)
      const start = Math.max(0, info.size - maxBytes)
      const handle = await open(file, 'r')
      try {
        const buffer = Buffer.alloc(info.size - start)
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, start)
        return buffer.subarray(0, bytesRead).toString('utf8').trim()
      } finally {
        await handle.close()
      }
    } catch {
      return ''
    }
  }

  private async waitForReady(
    settings: StrataSettings,
    pid: string,
    errorLog: string,
    outputLog: string
  ): Promise<void> {
    const deadline = Date.now() + settings.readyTimeoutSeconds * 1_000
    let lastError = ''
    while (Date.now() < deadline) {
      try {
        await this.fetchModels(settings)
        return
      } catch (error) {
        lastError = error instanceof Error ? error.message : `${error}`
      }
      if (pid && !this.isAlive(pid)) {
        const tail = (await this.logTail(errorLog)) || (await this.logTail(outputLog))
        throw new Error(`${t('processExited')}${tail ? `\n${tail}` : ''}`)
      }
      await waitTime(1_000)
    }
    const tail = (await this.logTail(errorLog)) || (await this.logTail(outputLog))
    throw new Error(
      `${t('startTimeout')}${lastError ? ` (${lastError})` : ''}${tail ? `\n${tail}` : ''}`
    )
  }

  getSettings() {
    return new ForkPromise<SettingsSnapshot>(async (resolve) => {
      const exists = existsSync(this.settingsPath)
      resolve({ settings: await this.readSettings(), path: this.settingsPath, exists })
    })
  }

  saveSettings(input: unknown) {
    return new ForkPromise<SettingsSnapshot>(async (resolve, reject) => {
      try {
        const settings = normalizeSettings(input)
        await mkdir(this.dataDir, { recursive: true })
        const stage = `${this.settingsPath}.tmp`
        await writeFile(stage, JSON.stringify(settings, null, 2) + '\n')
        await rename(stage, this.settingsPath)
        resolve({ settings, path: this.settingsPath, exists: true })
      } catch (error) {
        reject(error)
      }
    })
  }

  validateSettings() {
    return new ForkPromise<{ ok: boolean; issues: string[]; settings: StrataSettings }>(
      async (resolve, reject) => {
        try {
          const settings = await this.readSettings()
          const issues = this.validate(settings)
          resolve({ ok: issues.length === 0, issues, settings })
        } catch (error) {
          reject(error)
        }
      }
    )
  }

  probe(input?: unknown) {
    return new ForkPromise<ProbeResult>(async (resolve) => {
      const settings = input ? normalizeSettings(input) : await this.readSettings()
      try {
        const models = await this.fetchModels(settings)
        resolve({ ok: true, endpoint: apiUrl(settings), models })
      } catch (error) {
        resolve({
          ok: false,
          endpoint: apiUrl(settings),
          models: [],
          error: error instanceof Error ? error.message : `${error}`
        })
      }
    })
  }

  allInstalledVersions(_setup: unknown) {
    return new ForkPromise<SoftInstalled[]>(async (resolve, reject) => {
      try {
        const settings = await this.readSettings()
        if (!settings.command || !existsSync(settings.command)) {
          resolve([])
          return
        }
        // launch.json is written once ready; the PID file exists as soon as spawn returns,
        // so it also recovers a server whose readiness record never landed.
        const state = this.readLaunchState()
        const pid = state?.pid ?? (await this.readPidFromFile(this.pidFile))
        const markers = [
          ...new Set([settings.command, ...(state?.markers ?? ownershipMarkers(settings))])
        ].filter(Boolean)
        let run = false
        if (pid && this.isAlive(pid)) {
          const list = await StopProcessListFetch()
          const root = list.find((item) => item.PID === pid)
          run =
            ProcessOwnedPidsByPid(pid, list, markers).length > 0 ||
            (!!root && !root.COMMAND?.trim() && this.isAlive(pid))
        }
        resolve([
          {
            typeFlag: this.type as SoftInstalled['typeFlag'],
            version: settings.label,
            bin: settings.command,
            path: settings.cwd || dirname(settings.command),
            num: null,
            enable: true,
            run,
            running: false,
            pid: run ? pid : undefined
          }
        ])
      } catch (error) {
        reject(error)
      }
    })
  }

  getConfigFiles(): Array<{ name: string; path: string }> {
    const files = [{ name: 'settings.json', path: this.settingsPath }]
    try {
      const settings = normalizeSettings(JSON.parse(readFileSync(this.settingsPath, 'utf8')))
      if (settings.config) files.push({ name: 'launcher config', path: settings.config })
    } catch {}
    return files
  }

  getLogFiles(): Array<{ name: string; path: string }> {
    return [
      { name: 'stdout', path: this.stdoutPath },
      { name: 'stderr', path: this.stderrPath }
    ]
  }

  protected ownedProcessMarkers(version: SoftInstalled): string[] {
    const specific = this.readLaunchState()?.markers ?? []
    return [
      ...new Set([version?.bin, ...specific].filter((value): value is string => !!value?.trim()))
    ]
  }

  _startServer(version: SoftInstalled) {
    return new ForkPromise(async (resolve, reject, on) => {
      this.pidPath = this.pidFile
      try {
        const settings = await this.readSettings()
        const issues = this.validate(settings)
        if (issues.length) throw new Error(issues.join('\n'))
        // The working directory defaults to the launcher's directory; {cwd} and the
        // recorded ownership markers must describe where the process actually runs.
        if (!settings.cwd) settings.cwd = dirname(settings.command)
        if (await this.portInUse(settings.port)) {
          throw new Error(`${t('portInUse')} ${settings.port}`)
        }
        const args = buildArgs(settings)
        await mkdir(this.logDir, { recursive: true })
        await writeFile(this.stdoutPath, '')
        await writeFile(this.stderrPath, '')
        on({
          'APP-On-Log': AppLog('info', `${this.type}: starting ${settings.command}`)
        })
        const started = await serviceStartSpawn({
          version,
          pidPath: this.pidFile,
          baseDir: this.logDir,
          bin: settings.command,
          execArgs: args,
          execEnv: settings.env,
          cwd: settings.cwd,
          outFile: this.stdoutPath,
          errFile: this.stderrPath,
          sensitive: true,
          on
        })
        const pid = started['APP-Service-Start-PID']
        const endpoint = apiUrl(settings)
        try {
          await this.waitForReady(settings, pid, this.stderrPath, this.stdoutPath)
          await this.writeLaunchState({
            pid,
            markers: ownershipMarkers(settings)
          })
        } catch (error) {
          const message = error instanceof Error ? error.message : `${error}`
          let cleanup = ''
          try {
            await this._stopServer(version).on(on)
          } catch (cleanupError) {
            cleanup = cleanupError instanceof Error ? cleanupError.message : `${cleanupError}`
          }
          throw new Error(cleanup ? `${message}\n${t('cleanupFailed')} ${cleanup}` : message)
        }
        on({
          'APP-On-Log': AppLog('info', `${this.type}: ready at ${endpoint}`)
        })
        resolve({ ...started, endpoint })
      } catch (error) {
        const message = error instanceof Error ? error.message : `${error}`
        on({ 'APP-On-Log': AppLog('error', `${this.type}: ${message}`) })
        reject(error)
      }
    })
  }

  _stopServer(version: SoftInstalled, ...args: unknown[]) {
    this.pidPath = this.pidFile
    const stopping = super._stopServer(version, ...args)
    return new ForkPromise(async (resolve, reject, on) => {
      try {
        const state = this.readLaunchState()
        const result = await stopping.on((data) => {
          if ('APP-Service-Stop-Success' in data) return
          on(data)
        })
        const stopped = Array.isArray(result?.['APP-Service-Stop-PID'])
          ? result['APP-Service-Stop-PID']
          : []
        if (!stopped.length && state?.pid && this.isAlive(state.pid)) {
          let owned = false
          try {
            const list = await StopProcessListFetch()
            owned =
              ProcessOwnedPidsByPid(state.pid, list, this.ownedProcessMarkers(version)).length > 0
          } catch {
            // Cannot verify; keep the ownership record instead of claiming a stop.
            owned = true
          }
          if (owned) throw new Error(`${t('stopIncomplete')} ${state.pid}`)
        }
        await rm(this.launchStatePath, { force: true }).catch(() => {})
        on({ 'APP-Service-Stop-Success': true })
        resolve(result)
      } catch (error) {
        reject(error)
      }
    })
  }
}

export default new Strata()
