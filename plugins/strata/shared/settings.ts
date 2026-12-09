export const DEFAULT_PORT = 8080
export const DEFAULT_HOST = '127.0.0.1'
export const DEFAULT_HEALTH_PATH = '/v1/models'
export const DEFAULT_READY_TIMEOUT_SECONDS = 300
export const MIN_READY_TIMEOUT_SECONDS = 5
// The host abandons a start request after 360 seconds; leave room for spawn and cleanup.
export const MAX_READY_TIMEOUT_SECONDS = 300

/** Options the plugin writes itself, after the launcher script and the person's own arguments. */
export const MANAGED_FLAGS = ['--config', '--host', '--port'] as const

export interface StrataSettings {
  /** Executable that starts the server (python.exe of the install, or a launcher of your own). */
  command: string
  /** Arguments, one per line in the editor: the launcher script first, then anything extra. */
  args: string[]
  /** Working directory of the install; the config list is scanned here. */
  cwd: string
  /** Install folder the settings were discovered from (display and rescan only). */
  install: string
  /** Path of the strata-<model>.json run config the plugin passes as --config. */
  config: string
  /** Address the server binds; the plugin writes --host. */
  host: string
  /** HTTP port of the server; the plugin writes --port and probes it. */
  port: number
  /** Health endpoint path used to decide readiness. */
  healthPath: string
  /** How long to wait for the health endpoint after spawn. */
  readyTimeoutSeconds: number
  /** Display label of this instance. */
  label: string
}

export type SettingsIssueCode =
  | 'pathNotAbsolute'
  | 'configRequired'
  | 'configInvalid'
  | 'managedArg'
  | 'hostInvalid'
  | 'portInvalid'
  | 'healthPathInvalid'
  | 'readyTimeoutInvalid'

export interface SettingsIssue {
  code: SettingsIssueCode
  /** Offending value, appended to the translated message. */
  detail?: string
}

export const defaultSettings = (): StrataSettings => ({
  command: '',
  args: [],
  cwd: '',
  install: '',
  config: '',
  host: DEFAULT_HOST,
  port: DEFAULT_PORT,
  healthPath: DEFAULT_HEALTH_PATH,
  readyTimeoutSeconds: DEFAULT_READY_TIMEOUT_SECONDS,
  label: 'Strata'
})

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

const integer = (value: unknown, fallback: number, min: number, max: number): number => {
  const parsed = typeof value === 'number' ? value : Number.parseInt(`${value ?? ''}`, 10)
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : fallback
}

const stringList = (value: unknown): string[] => {
  const source = typeof value === 'string' ? value.split(/\r?\n/) : value
  if (!Array.isArray(source)) return []
  return source
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter(Boolean)
}

/** Splits `--flag value` / `--flag=value` out of an argument list; the last value wins. */
const takeFlag = (args: string[], flag: string): { args: string[]; value?: string } => {
  const kept: string[] = []
  let value: string | undefined
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]
    if (arg === flag) {
      value = args[index + 1] ?? value
      index += 1
      continue
    }
    if (arg.startsWith(`${flag}=`)) {
      value = arg.slice(flag.length + 1)
      continue
    }
    kept.push(arg)
  }
  return { args: kept, value }
}

/**
 * Settings written before 0.1.6 kept every option in `args` and everything else as
 * placeholders (`{port}`, `{model}`, `{cwd}`, `{config}`). They are expanded with the
 * values of that file, then the options the plugin manages move into their fields.
 */
const normalizeLegacyArgs = (
  rawArgs: string[],
  raw: Record<string, unknown>,
  host: string,
  port: number,
  cwd: string,
  config: string
): { args: string[]; host: string; port: number; config: string } => {
  const expanded = rawArgs.map((arg) =>
    arg
      .replace(/\{port\}/g, `${port}`)
      .replace(/\{host\}/g, host)
      .replace(/\{model\}/g, text(raw.model))
      .replace(/\{cwd\}/g, cwd)
      .replace(/\{config\}/g, config)
  )
  // The head of the command is the plugin's now: an old settings file that spelled it
  // out keeps only its real extras.
  const stripped: string[] = []
  for (let index = 0; index < expanded.length; index += 1) {
    const arg = expanded[index]
    if (arg === 'serve/server.py' || arg === 'serve.server') continue
    if (arg === '-m') {
      if (expanded[index + 1] === 'serve.server') index += 1
      continue
    }
    if (arg === '--engine') {
      if (expanded[index + 1] === 'strata') index += 1
      continue
    }
    stripped.push(arg)
  }
  const withoutPort = takeFlag(stripped, '--port')
  const withoutHost = takeFlag(withoutPort.args, '--host')
  const withoutConfig = takeFlag(withoutHost.args, '--config')
  return {
    args: withoutConfig.args,
    host: withoutHost.value || host,
    port: integer(withoutPort.value, port, 1, 65535),
    config: withoutConfig.value || config
  }
}

export const normalizeSettings = (raw: unknown): StrataSettings => {
  const source = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const healthPath = text(source.healthPath)
  const cwd = text(source.cwd)
  const host = text(source.host) || DEFAULT_HOST
  const port = integer(source.port, DEFAULT_PORT, 1, 65535)
  const legacy = normalizeLegacyArgs(
    stringList(source.args),
    source,
    host,
    port,
    cwd,
    text(source.config)
  )
  return {
    command: text(source.command),
    args: legacy.args,
    cwd,
    install: text(source.install),
    config: legacy.config,
    host: legacy.host,
    port: legacy.port,
    healthPath: healthPath.startsWith('/') ? healthPath : DEFAULT_HEALTH_PATH,
    readyTimeoutSeconds: integer(
      source.readyTimeoutSeconds,
      DEFAULT_READY_TIMEOUT_SECONDS,
      MIN_READY_TIMEOUT_SECONDS,
      MAX_READY_TIMEOUT_SECONDS
    ),
    label: text(source.label) || defaultSettings().label
  }
}

const HOST_NAME = /^[^\s/\\]+$/

/**
 * Issues that normalization cannot rule out: it clamps the numeric/text fields
 * to their defaults but does not invent a config. The launcher and the working
 * directory are derived from the config path, so the config is the only path this
 * has to insist on.
 */
export const settingsIssues = (settings: StrataSettings): SettingsIssue[] => {
  const issues: SettingsIssue[] = []
  if (!settings.config) issues.push({ code: 'configRequired' })
  if (!HOST_NAME.test(settings.host)) issues.push({ code: 'hostInvalid', detail: settings.host })
  return issues
}

/**
 * Paths the launcher receives must be absolute. The platform test comes from
 * node:path in the fork, because this module is also bundled for the renderer.
 */
export const absolutePathIssues = (
  settings: StrataSettings,
  isAbsolute: (path: string) => boolean
): SettingsIssue[] => {
  const paths = [settings.command, settings.cwd, settings.config]
  return [...new Set(paths.filter(Boolean))]
    .filter((path) => !isAbsolute(path))
    .map((path) => ({ code: 'pathNotAbsolute', detail: path }))
}

const rawObject = (raw: unknown): Record<string, unknown> =>
  raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}

/** A value normalization would replace with its default is invalid only when it was given. */
const hasValue = (value: unknown): boolean =>
  value !== undefined && value !== null && !(typeof value === 'string' && !value.trim())

const invalidInteger = (value: unknown, min: number, max: number): boolean => {
  if (!hasValue(value)) return false
  const parsed = typeof value === 'number' ? value : Number.parseInt(`${value}`, 10)
  return !Number.isInteger(parsed) || parsed < min || parsed > max
}

/** Managed flags in the draft's own arguments: the plugin has to be the only source. */
export const managedArgIssues = (raw: unknown): SettingsIssue[] => {
  const source = rawObject(raw)
  const args = stringList(source.args)
  const issues: SettingsIssue[] = []
  for (const flag of MANAGED_FLAGS) {
    if (args.some((arg) => arg === flag || arg.startsWith(`${flag}=`))) {
      issues.push({ code: 'managedArg', detail: flag })
    }
  }
  return issues
}

/**
 * Validates an editor draft before normalization. Normalization changes explicitly
 * invalid numbers and paths into defaults, so a stored settings object can no longer
 * show that the user typed them; this helper reports the values as they were entered.
 */
export const draftSettingsIssues = (raw: unknown): SettingsIssue[] => {
  const source = rawObject(raw)
  const issues = [...settingsIssues(normalizeSettings(raw)), ...managedArgIssues(raw)]
  if (invalidInteger(source.port, 1, 65535)) {
    issues.push({ code: 'portInvalid', detail: `${source.port}` })
  }
  if (hasValue(source.host) && !HOST_NAME.test(text(source.host))) {
    issues.push({ code: 'hostInvalid', detail: text(source.host) })
  }
  if (hasValue(source.healthPath)) {
    const value = typeof source.healthPath === 'string' ? source.healthPath.trim() : ''
    if (!value.startsWith('/')) {
      issues.push({ code: 'healthPathInvalid', detail: value })
    }
  }
  if (
    invalidInteger(source.readyTimeoutSeconds, MIN_READY_TIMEOUT_SECONDS, MAX_READY_TIMEOUT_SECONDS)
  ) {
    issues.push({
      code: 'readyTimeoutInvalid',
      detail: `${source.readyTimeoutSeconds}`
    })
  }
  return issues
}

/**
 * Working directory the launcher really runs in: the configured cwd, or the
 * launcher's own directory when it is empty. Separators are read without node:path
 * so the renderer can bundle this module. A bare command name has no directory.
 */
export const effectiveCwd = (settings: StrataSettings): string => {
  const cwd = settings.cwd.trim()
  if (cwd) return cwd
  const command = settings.command.trim()
  const index = Math.max(command.lastIndexOf('/'), command.lastIndexOf('\\'))
  if (index < 0) return ''
  if (index === 0) return command.slice(0, 1)
  const directory = command.slice(0, index)
  // Keep the separator on a drive root so "C:" becomes "C:\" and stays absolute.
  return directory.endsWith(':') ? `${directory}${command[index]}` : directory
}

/**
 * The head of the command is the plugin's own: Strata starts `-m serve.server`
 * with `--engine strata`, and the run config plus the transport are written here.
 * The person's extra arguments come last, so they cannot replace the head.
 */
export const buildArgs = (settings: StrataSettings): string[] => {
  const args = ['-m', 'serve.server', '--engine', 'strata']
  if (settings.config) args.push('--config', settings.config)
  args.push('--host', settings.host || DEFAULT_HOST, '--port', `${settings.port}`)
  args.push(...settings.args)
  return args
}

export interface InvocationPlan {
  command: string
  cwd: string
  args: string[]
}

export const invocationPlan = (settings: StrataSettings): InvocationPlan => {
  const args = buildArgs(settings)
  const cwd = effectiveCwd(settings)
  return {
    command: settings.command,
    cwd,
    args
  }
}

/**
 * One pasteable line for the launcher, formatted like llama.cpp's launch preview:
 * PowerShell on Windows, a POSIX shell elsewhere.
 */
export const formatInvocation = (plan: InvocationPlan, platform: 'win32' | 'posix'): string => {
  if (!plan.command.trim()) return ''
  const escapedQuote = platform === 'win32' ? "''" : `'"'"'`
  const quote = (value: string) => `'${value.replace(/'/g, escapedQuote)}'`
  const command =
    (platform === 'win32' ? '& ' : '') + [plan.command, ...plan.args].map(quote).join(' ')
  if (!plan.cwd) return command
  return (
    (platform === 'win32'
      ? `Set-Location -LiteralPath ${quote(plan.cwd)}; `
      : `cd ${quote(plan.cwd)} && `) + command
  )
}

/** Loopback URL used for readiness probes, regardless of the server's bind address. */
export const healthUrl = (settings: StrataSettings): string =>
  `http://127.0.0.1:${settings.port}${settings.healthPath}`

export const apiUrl = (settings: StrataSettings): string => `http://127.0.0.1:${settings.port}/v1`

/**
 * Splits the extra-arguments text into argv tokens. Whitespace separates tokens;
 * single and double quotes keep a path together, and `\"` escapes a quote inside
 * double quotes. Nothing is executed, so shell operators stay ordinary tokens.
 */
export const parseArgsText = (value: string): string[] => {
  const result: string[] = []
  let current = ''
  let quote = ''
  let started = false
  const finish = () => {
    if (started) result.push(current)
    current = ''
    started = false
  }
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index]
    if (!quote && /\s/.test(char)) {
      finish()
      continue
    }
    started = true
    if (quote) {
      if (char === quote) {
        quote = ''
        continue
      }
      if (char === '\\' && quote === '"' && value[index + 1] === '"') {
        current += '"'
        index += 1
        continue
      }
      current += char
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      continue
    }
    current += char
  }
  finish()
  return result
}

/** One line of extra arguments: tokens with spaces are quoted so the text round-trips. */
export const formatArgsText = (args: string[]): string =>
  args
    .map((arg) => (/[\s"']/.test(arg) ? `"${arg.replace(/"/g, '\\"')}"` : arg))
    .join(' ')

/**
 * Paths that appear on the launcher command line and prove process ownership.
 * Only path-like argv tokens count, so flags, ports and engine names do not mark a
 * process, and a file the launcher never receives cannot be used as evidence.
 * The config the plugin passes is such a path. A command line without any path
 * falls back to the executable path recorded at launch.
 */
export const ownershipMarkers = (settings: StrataSettings): string[] => {
  const markers = buildArgs(settings).filter(
    (arg) => arg && !arg.startsWith('-') && (arg.includes('/') || arg.includes('\\'))
  )
  const unique = [...new Set(markers.map((item) => item.trim()).filter(Boolean))]
  return unique.length ? unique : [settings.command.trim()].filter(Boolean)
}

/** What launch.json records about the instance that is running. */
export interface LaunchState {
  pid: string
  /** Settings that were spawned. Absent in records written before snapshots existed. */
  settings?: StrataSettings
  markers: string[]
}

/** Fork responses shared by the editor and the plugin backend. */
export interface SettingsSnapshot {
  settings: StrataSettings
  /** Settings of the live instance, when one is running. */
  active?: StrataSettings
  path: string
  exists: boolean
}

export interface SaveSnapshot {
  settings: StrataSettings
  issues: string[]
  path: string
  exists: boolean
}

/** One `strata-<model>.json` run config found in an install. */
export interface StrataConfigFile {
  /** Install folder the config belongs to. */
  install: string
  /** File name. */
  file: string
  /** Absolute path. */
  path: string
  /** display_name from the file, else its file name. */
  displayName: string
}

/** An install folder the plugin can start, with its interpreter and run configs. */
export interface StrataInstall {
  dir: string
  /** The interpreter that runs the serve package, empty when none was found. */
  python: string
  configs: StrataConfigFile[]
}

/** What a run config implies about the command that starts it. */
export interface ResolvedConfig {
  config: string
  /** Install folder whose run config was chosen. */
  install: string
  /** Working directory of the serve package. */
  cwd: string
  /** Interpreter of the install, empty when none was found. */
  command: string
}

export interface StrataDiscovery {
  installs: StrataInstall[]
}

/**
 * Reads a launch.json record. Ownership rests on the recorded markers alone, so a
 * legacy record without settings still describes its own process tree; current
 * settings are never allowed to widen it. A record without identity is discarded.
 */
export const normalizeLaunchState = (raw: unknown): LaunchState | undefined => {
  const source = rawObject(raw)
  const pid = text(source.pid)
  const markers = Array.isArray(source.markers) ? stringList(source.markers) : []
  if (!pid || !markers.length) return undefined
  const settings = source.settings ? normalizeSettings(source.settings) : undefined
  return { pid, ...(settings ? { settings } : {}), markers }
}
