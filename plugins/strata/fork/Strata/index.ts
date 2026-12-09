import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { mkdir, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { connect } from 'node:net'
import { isAbsolute, basename, dirname, join } from 'node:path'
import axios from 'axios'
import { Base } from '@fork/module/Base'
import { AppLog, waitTime } from '@fork/Fn'
import { serviceStartSpawn } from '@fork/util/ServiceStart'
import { ForkPromise } from '@shared/ForkPromise'
import { ProcessOwnedPidsByPid, type PItem } from '@shared/Process'
import { StopProcessListFetch } from '@shared/StopProcessList'
import type { SoftInstalled } from '@shared/app'
import {
  absolutePathIssues,
  apiUrl,
  draftSettingsIssues,
  effectiveCwd,
  healthUrl,
  invocationPlan,
  normalizeLaunchState,
  normalizeSettings,
  ownershipMarkers,
  type LaunchState,
  type ResolvedConfig,
  type SaveSnapshot,
  type SettingsIssue,
  type SettingsSnapshot,
  type StrataConfigFile,
  type StrataDiscovery,
  type StrataInstall,
  type StrataSettings
} from '../../shared/settings'
import { t } from '../lang'

const issueText = (issue: SettingsIssue): string => {
  const detail = issue.detail ? ` ${issue.detail}` : ''
  return `${t(issue.code)}${detail}`
}

let settingsWriteSeq = 0

const isFile = (path: string): boolean => {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

const isDirectory = (path: string): boolean => {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

const PYTHON_CANDIDATES = [
  join('python', 'python.exe'),
  join('.venv', 'Scripts', 'python.exe'),
  join('.venv', 'bin', 'python'),
  join('venv', 'Scripts', 'python.exe'),
  join('venv', 'bin', 'python')
]

const readJsonFile = (path: string): Record<string, unknown> | undefined => {
  try {
    const value = JSON.parse(readFileSync(path, 'utf8'))
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}

const stringList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []

/** The folder Strata keeps the run configs of an install in: the app root, or the checkout. */
const configDirFor = (dir: string): string =>
  basename(dir) === 'current' && basename(dirname(dir)) === 'terminal' ? dirname(dirname(dir)) : dir

/** The run config names Strata writes, from strata_control/discovery.py `_is_config`. */
const isRunConfigName = (name: string): boolean =>
  name.startsWith('strata-') &&
  name.endsWith('.json') &&
  !name.endsWith('.shared-settings.json') &&
  name.length > 'strata-.json'.length

/**
 * The folders Strata keeps an install's run configs in: the app root, and `<root>\install`
 * for a component store (strata_control/discovery.py `component_store_install`).
 */
const configDirsFor = (dir: string): string[] => {
  const root = configDirFor(dir)
  const store = join(root, 'install')
  return isDirectory(store) ? [root, store] : [root]
}

/**
 * The run configs of an install: `strata-<model>.json`, the name setup writes.
 * Other JSON files in the same folder, such as the Control bundle's BUNDLE.json,
 * are not run configs.
 */
const configFiles = (dir: string): StrataConfigFile[] => {
  const files: StrataConfigFile[] = []
  const seen = new Set<string>()
  for (const folder of configDirsFor(dir)) {
    let names: string[] = []
    try {
      names = readdirSync(folder)
    } catch {
      continue
    }
    for (const file of names.filter(isRunConfigName).sort()) {
      const path = join(folder, file)
      if (seen.has(path)) continue
      seen.add(path)
      const value = readJsonFile(path) ?? {}
      files.push({
        install: dir,
        file,
        path,
        displayName: `${value.display_name ?? ''}`.trim() || file.replace(/\.json$/, '')
      })
    }
  }
  return files
}

const pythonFor = (dir: string): string => {
  for (const candidate of PYTHON_CANDIDATES) {
    const path = join(dir, candidate)
    if (isFile(path)) return path
  }
  return ''
}

/** An install is the folder that holds the serve package Strata starts with -m. */
const isInstall = (dir: string): boolean =>
  isFile(join(dir, 'serve', '__init__.py')) || isFile(join(dir, 'serve', 'server.py'))

/**
 * The install a run config belongs to. Strata keeps the configs in the app root (or its
 * `install` folder for a component store) and the serve tree in `<root>\terminal\current`;
 * a checkout keeps both under its terminal folder. The config path is therefore enough to
 * find the interpreter.
 */
const resolveConfigInstall = (config: string): Omit<ResolvedConfig, 'config'> | undefined => {
  if (!config) return undefined
  const folder = dirname(config)
  const parent = basename(folder) === 'install' ? dirname(folder) : folder
  const root = basename(parent) === 'launch' ? dirname(parent) : parent
  for (const dir of [join(root, 'terminal', 'current'), root, folder]) {
    if (isDirectory(dir) && isInstall(dir)) {
      return { install: dir, cwd: dir, command: pythonFor(dir) }
    }
  }
  // No serve package beside the config: keep the folder it names, so the settings
  // page can still show where the file is and what is missing.
  return { install: root, cwd: join(root, 'terminal', 'current'), command: '' }
}

/**
 * The launcher and the working directory are not settings of their own: they follow
 * from the install that holds the chosen run config, so a moved install only needs
 * the config path updated. A config kept outside an install falls back to the first
 * install found on this PC.
 */
const deriveInstall = (settings: StrataSettings): StrataSettings => {
  if (!settings.config) return settings
  const found = resolveConfigInstall(settings.config)
  if (found?.command) {
    return { ...settings, install: found.install, cwd: found.cwd, command: found.command }
  }
  if (found && isInstall(found.cwd)) {
    return { ...settings, install: found.install, cwd: found.cwd }
  }
  const scanned = scanInstalls().installs.find((item) => item.python)
  if (scanned) return { ...settings, install: scanned.dir, cwd: scanned.dir, command: scanned.python }
  return found ? { ...settings, install: found.install, cwd: found.cwd } : settings
}

/**
 * Install folders Strata itself records, plus the folder it installs into by default.
 * Strata records the app root (the folder that holds `terminal` and `launch`); some
 * versions record its `install` marker folder instead, so both forms are tried.
 */
const rememberedDirs = (): string[] => {
  const out: string[] = []
  const appData = process.env.APPDATA ?? ''
  const localAppData = process.env.LOCALAPPDATA ?? ''
  const addRoot = (root: string) => {
    const value = root.trim()
    if (!value) return
    const base = basename(value) === 'install' ? dirname(value) : value
    out.push(value, join(value, 'terminal', 'current'), join(base, 'terminal', 'current'))
  }
  for (const file of [
    join(appData, 'Strata', 'settings.json'),
    join(localAppData, 'Strata', 'settings.json')
  ]) {
    const value = readJsonFile(file) ?? {}
    for (const item of stringList(value.installs)) addRoot(item)
    addRoot(`${value.install_root ?? ''}`)
  }
  if (localAppData) out.push(join(localAppData, 'Strata', 'terminal', 'current'))
  return [...new Set(out.filter(Boolean))]
}

const scanInstalls = (): StrataDiscovery => {
  const seen = new Set<string>()
  const installs: StrataInstall[] = []
  for (const raw of rememberedDirs()) {
    const dir = raw.trim()
    if (!dir || seen.has(dir) || !isDirectory(dir) || !isInstall(dir)) continue
    seen.add(dir)
    installs.push({ dir, python: pythonFor(dir), configs: configFiles(dir) })
  }
  return { installs }
}

class Strata extends Base {
  private serverStarting = false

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
    return deriveInstall(normalizeSettings(await this.readRawSettings()))
  }

  private async readRawSettings(): Promise<unknown> {
    try {
      return JSON.parse(await readFile(this.settingsPath, 'utf8'))
    } catch {
      return undefined
    }
  }

  private readLaunchState(): LaunchState | undefined {
    try {
      return normalizeLaunchState(JSON.parse(readFileSync(this.launchStatePath, 'utf8')))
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

  /**
   * The recorded instance, or the PID file left by a start that ended before
   * readiness. The saved settings are the only ownership record in that case.
   */
  private async launchStateFor(settings: StrataSettings): Promise<LaunchState | undefined> {
    const recorded = this.readLaunchState()
    if (recorded) return recorded
    const pid = await this.readPidFromFile(this.pidFile)
    const markers = ownershipMarkers(settings)
    return pid && markers.length ? { pid, markers } : undefined
  }

  /** A recorded instance is live while its PID row is owned or its command is unreadable. */
  private async isRunning(state: LaunchState): Promise<boolean> {
    const list = await StopProcessListFetch()
    const root = list.find((item) => item.PID === state.pid)
    return (
      !!root &&
      (!`${root.COMMAND ?? ''}`.trim() ||
        ProcessOwnedPidsByPid(state.pid, list, state.markers).length > 0)
    )
  }

  /** Draft issues first, then paths and the filesystem checks a start would hit. */
  private issuesFor(raw: unknown): string[] {
    const settings = deriveInstall(normalizeSettings(raw))
    const messages = [...draftSettingsIssues(raw), ...absolutePathIssues(settings, isAbsolute)].map(
      issueText
    )
    // A relative path already failed above; probing it here would resolve it against
    // the fork's own directory and report a second, misleading error.
    if (isAbsolute(settings.command) && !isFile(settings.command)) {
      messages.push(`${t('commandNotFound')} ${settings.command}`)
    }
    if (isAbsolute(settings.cwd) && !isDirectory(settings.cwd)) {
      messages.push(`${t('cwdNotFound')} ${settings.cwd}`)
    }
    if (isAbsolute(settings.cwd) && !isInstall(settings.cwd)) {
      messages.push(`${t('serverMissing')} ${settings.cwd}`)
    }
    // The plugin always passes --config, so the file always matters.
    if (isAbsolute(settings.config) && !isFile(settings.config)) {
      messages.push(`${t('configNotFound')} ${settings.config}`)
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
      let active: StrataSettings | undefined
      // A saved settings file may already describe the next launch; the snapshot is
      // the only record of what the live instance actually uses. Legacy records have
      // no settings, so fall back to the saved file once the tree is known to be live.
      const settings = await this.readSettings()
      const state = await this.launchStateFor(settings)
      if (state && (await this.isRunning(state))) {
        active = state.settings ? deriveInstall(state.settings) : settings
      }
      resolve({ settings, active, path: this.settingsPath, exists })
    })
  }

  saveSettings(input: unknown) {
    return new ForkPromise<SaveSnapshot>(async (resolve, reject) => {
      try {
        // Incomplete settings stay savable; the response reports what a start would
        // still reject instead of failing the write.
        const settings = deriveInstall(normalizeSettings(input))
        await mkdir(this.dataDir, { recursive: true })
        const stage = `${this.settingsPath}.${process.pid}.${++settingsWriteSeq}.tmp`
        await writeFile(stage, JSON.stringify(settings, null, 2) + '\n')
        await rename(stage, this.settingsPath)
        resolve({
          settings,
          // Report against the submitted draft: normalization clamps invalid
          // numbers into defaults, which would hide what the editor sent.
          issues: this.issuesFor(input),
          path: this.settingsPath,
          exists: true
        })
      } catch (error) {
        reject(error)
      }
    })
  }

  /** Install folders found on this PC, each with its interpreter and run configs. */
  discover() {
    return new ForkPromise<StrataDiscovery>(async (resolve) => {
      resolve(scanInstalls())
    })
  }

  /** What a run config implies about the command: install, working directory, interpreter. */
  resolveConfig(path: unknown) {
    return new ForkPromise<ResolvedConfig>(async (resolve) => {
      const config = `${path ?? ''}`.trim()
      const derived = deriveInstall(normalizeSettings({ config }))
      resolve({
        config,
        install: derived.install,
        cwd: derived.cwd,
        command: derived.command
      })
    })
  }

  /**
   * What a start would hit beyond the settings themselves: the interpreter and the
   * serve package the command needs, the run config it names, and the port.
   */
  check(input?: unknown) {
    return new ForkPromise<{ ok: boolean; issues: string[] }>(async (resolve) => {
      const settings = deriveInstall(
        input === undefined ? await this.readSettings() : normalizeSettings(input)
      )
      const issues: string[] = []
      if (settings.command && !isFile(settings.command)) {
        issues.push(`${t('commandNotFound')} ${settings.command}`)
      }
      const cwd = effectiveCwd(settings)
      if (!isInstall(cwd)) issues.push(`${t('serverMissing')} ${cwd}`)
      if (!isFile(settings.config)) {
        issues.push(`${t('configNotFound')} ${settings.config}`)
      } else if (!readJsonFile(settings.config)) {
        issues.push(`${t('configInvalid')} ${settings.config}`)
      }
      // A running instance owns the port; only a foreign listener is an issue.
      const state = this.readLaunchState()
      const running = state ? await this.isRunning(state) : false
      if (!running && (await this.portInUse(settings.port))) {
        issues.push(`${t('portInUse')} ${settings.port}`)
      }
      resolve({ ok: issues.length === 0, issues })
    })
  }

  allInstalledVersions(_setup: unknown) {
    return new ForkPromise<SoftInstalled[]>(async (resolve, reject) => {
      try {
        const settings = await this.readSettings()
        // launch.json is the only proof of which PID and command line belong to
        // this instance, so a reused PID is never reported as this service.
        // An unreadable settings.json reads as defaults instead of failing the list.
        const state = await this.launchStateFor(settings)
        const run = state ? await this.isRunning(state) : false
        // While the instance runs, the snapshot describes it; settings.json may
        // already hold the configuration of the next launch.
        const shown = run && state?.settings ? deriveInstall(state.settings) : settings
        // No launcher means no instance to show.
        if (!shown.command) {
          resolve([])
          return
        }
        resolve([
          {
            typeFlag: this.type as SoftInstalled['typeFlag'],
            version: shown.label,
            bin: shown.command,
            path: effectiveCwd(shown),
            num: null,
            enable: true,
            run,
            running: false,
            pid: run ? state?.pid : undefined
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
    // The working directory is too broad for substring ownership matching on Unix;
    // the launcher path and argv markers already identify the tree.
    return [...new Set([version?.bin, ...specific])].filter(
      (value): value is string => !!value?.trim()
    )
  }

  /** Windows discovery takes markers as an argument instead of ownedProcessMarkers. */
  protected windowsServiceTargets(
    version: SoftInstalled,
    extraMarkers: string[] = [],
    rootPredicate?: (process: PItem) => boolean
  ) {
    const markers = this.readLaunchState()?.markers ?? []
    return super.windowsServiceTargets(version, [...markers, ...extraMarkers], rootPredicate)
  }

  _startServer(version: SoftInstalled) {
    return new ForkPromise(async (resolve, reject, on) => {
      if (this.serverStarting) {
        reject(new Error(t('startInProgress')))
        return
      }
      this.serverStarting = true
      this.pidPath = this.pidFile
      try {
        // Read and validate right before spawn: Base stops the previous tree first,
        // and the settings page can save while that request is queued. Validation
        // sees the file as written, not the values normalization already repaired.
        const raw = await this.readRawSettings()
        const settings = deriveInstall(normalizeSettings(raw))
        const issues = this.issuesFor(raw)
        if (issues.length) throw new Error(issues.join('\n'))
        if (await this.portInUse(settings.port)) {
          throw new Error(`${t('portInUse')} ${settings.port}`)
        }
        const plan = invocationPlan(settings)
        await mkdir(this.logDir, { recursive: true })
        await writeFile(this.stdoutPath, '')
        await writeFile(this.stderrPath, '')
        on({
          'APP-On-Log': AppLog('info', `${this.type}: starting ${plan.command}`)
        })
        const started = await serviceStartSpawn({
          version,
          pidPath: this.pidFile,
          baseDir: this.logDir,
          bin: plan.command,
          execArgs: plan.args,
          cwd: plan.cwd || undefined,
          outFile: this.stdoutPath,
          errFile: this.stderrPath,
          sensitive: true,
          on
        })
        const pid = started['APP-Service-Start-PID']
        try {
          await this.waitForReady(settings, pid, this.stderrPath, this.stdoutPath)
          // The snapshot records the spawned settings and ownership only after
          // readiness, so a start that is still being cleaned up never looks like
          // a stoppable instance.
          await this.writeLaunchState({
            pid,
            settings,
            markers: ownershipMarkers(settings)
          })
        } catch (error) {
          const message = error instanceof Error ? error.message : `${error}`
          let cleanup = ''
          try {
            const stopped = await this._stopServer(version).on(on)
            if (this.isAlive(pid) && !stopped?.['APP-Service-Stop-PID']?.length) {
              cleanup = `${pid}`
            }
          } catch (cleanupError) {
            cleanup = cleanupError instanceof Error ? cleanupError.message : `${cleanupError}`
          }
          throw new Error(cleanup ? `${message}\n${t('cleanupFailed')} ${cleanup}` : message)
        }
        const endpoint = apiUrl(settings)
        on({
          'APP-On-Log': AppLog('info', `${this.type}: ready at ${healthUrl(settings)}`)
        })
        resolve({ ...started, endpoint })
      } catch (error) {
        const message = error instanceof Error ? error.message : `${error}`
        on({ 'APP-On-Log': AppLog('error', `${this.type}: ${message}`) })
        reject(error)
      } finally {
        this.serverStarting = false
      }
    })
  }

  _stopServer(version: SoftInstalled, ...args: unknown[]): ForkPromise<any> {
    this.pidPath = this.pidFile
    // Stop what the snapshot describes, not what settings.json holds now: a save
    // after the start may already name another launcher or working directory.
    const state = this.readLaunchState()
    const target = state?.settings
      ? { ...version, bin: state.settings.command, path: effectiveCwd(state.settings) }
      : version
    const stopping = super._stopServer(target, ...args)
    return new ForkPromise(async (resolve, reject, on) => {
      try {
        const result = await stopping.on((data) => {
          if ('APP-Service-Stop-Success' in data) return
          on(data)
        })
        // Base keeps the PID file when it confirmed nothing; only a stop that killed
        // something may drop the snapshot, so a live-but-unreadable root stays visible.
        if (result?.['APP-Service-Stop-PID']?.length) {
          // A failed removal must not turn a completed stop into an error.
          await rm(this.launchStatePath, { force: true }).catch(() => {})
        }
        on({ 'APP-Service-Stop-Success': true })
        resolve(result)
      } catch (error) {
        // The stop failed; keep launch.json for the next attempt.
        reject(error)
      }
    })
  }
}

export default new Strata()
