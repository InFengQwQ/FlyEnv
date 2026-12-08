export const DEFAULT_PORT = 8080
export const DEFAULT_HEALTH_PATH = '/v1/models'
export const DEFAULT_READY_TIMEOUT_SECONDS = 300
export const MIN_READY_TIMEOUT_SECONDS = 5
// The host abandons a start request after 360 seconds; leave room for spawn and cleanup.
export const MAX_READY_TIMEOUT_SECONDS = 300

export interface StrataSettings {
  /** Executable that starts the server (strata-poly.exe, python.exe, ...). */
  command: string
  /** Arguments, one per line in the editor. Supports {port}, {model}, {cwd} and {config}. */
  args: string[]
  /** Working directory for the launcher. Empty means the launcher's directory. */
  cwd: string
  /** HTTP port of the server; substituted into {port}. */
  port: number
  /** Optional model file; substituted into {model}. */
  model: string
  /** Optional config file the launcher reads; substituted into {config}. */
  config: string
  /** Extra environment variables for the launcher. */
  env: Record<string, string>
  /** Health endpoint path used to decide readiness. */
  healthPath: string
  /** How long to wait for the health endpoint after spawn. */
  readyTimeoutSeconds: number
  /** Display label of this instance. */
  label: string
}

export type SettingsIssueCode =
  | 'commandMissing'
  | 'shellLauncherUnsupported'
  | 'pathNotAbsolute'
  | 'envInvalid'
  | 'modelMissing'
  | 'configMissing'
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
  port: DEFAULT_PORT,
  model: '',
  config: '',
  env: {},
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

const envRecord = (value: unknown): Record<string, string> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const env: Record<string, string> = {}
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (typeof item === 'string') env[key] = item
  }
  return env
}

export const normalizeSettings = (raw: unknown): StrataSettings => {
  const source = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const healthPath = text(source.healthPath)
  return {
    command: text(source.command),
    args: stringList(source.args),
    cwd: text(source.cwd),
    port: integer(source.port, DEFAULT_PORT, 1, 65535),
    model: text(source.model),
    config: text(source.config),
    env: envRecord(source.env),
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

const ENV_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/
const SHELL_LAUNCHER = /\.(?:bat|cmd|ps1)$/i

const argsUse = (settings: StrataSettings, placeholder: string): boolean =>
  settings.args.some((arg) => arg.includes(placeholder))

/**
 * Issues that normalization cannot rule out: it clamps the numeric/text fields
 * to their defaults, but it keeps environment keys and does not invent a model.
 */
export const settingsIssues = (settings: StrataSettings): SettingsIssue[] => {
  const issues: SettingsIssue[] = []
  if (!settings.command) issues.push({ code: 'commandMissing' })
  // Base starts non-.exe launchers through cmd.exe without quoting the command line.
  if (SHELL_LAUNCHER.test(settings.command)) {
    issues.push({ code: 'shellLauncherUnsupported' })
  }
  for (const key of Object.keys(settings.env)) {
    if (!ENV_KEY.test(key)) issues.push({ code: 'envInvalid', detail: key })
  }
  if (argsUse(settings, '{model}') && !settings.model) {
    issues.push({ code: 'modelMissing' })
  }
  if (argsUse(settings, '{config}') && !settings.config) {
    issues.push({ code: 'configMissing' })
  }
  return issues
}

/**
 * Paths the launcher receives must be absolute. The platform test comes from
 * node:path in the fork, because this module is also bundled for the renderer.
 * A model or config only matters when an argument references it.
 */
export const absolutePathIssues = (
  settings: StrataSettings,
  isAbsolute: (path: string) => boolean
): SettingsIssue[] => {
  const paths = [
    settings.command,
    settings.cwd,
    argsUse(settings, '{model}') ? settings.model : '',
    argsUse(settings, '{config}') ? settings.config : ''
  ]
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

/**
 * Validates an editor draft before normalization. Normalization changes explicitly
 * invalid numbers and paths into defaults, so a stored settings object can no longer
 * show that the user typed them; this helper reports the values as they were entered.
 */
export const draftSettingsIssues = (raw: unknown): SettingsIssue[] => {
  const source = rawObject(raw)
  const issues = settingsIssues(normalizeSettings(raw))
  if (invalidInteger(source.port, 1, 65535)) {
    issues.push({ code: 'portInvalid', detail: `${source.port}` })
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

export const applyPlaceholders = (arg: string, settings: StrataSettings): string =>
  arg
    .replace(/\{port\}/g, `${settings.port}`)
    .replace(/\{model\}/g, settings.model)
    .replace(/\{cwd\}/g, effectiveCwd(settings))
    .replace(/\{config\}/g, settings.config)

export const buildArgs = (settings: StrataSettings): string[] =>
  settings.args.map((arg) => applyPlaceholders(arg, settings))

export interface InvocationPlan {
  command: string
  cwd: string
  args: string[]
  env: Record<string, string>
}

export const invocationPlan = (settings: StrataSettings): InvocationPlan => {
  const args = buildArgs(settings)
  const cwd = effectiveCwd(settings)
  return {
    command: settings.command,
    cwd,
    args,
    env: { ...settings.env }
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

export const parseArgsText = (value: string): string[] =>
  value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)

export const formatArgsText = (args: string[]): string => args.join('\n')

export interface ParsedEnv {
  env: Record<string, string>
  invalid: string[]
}

export const parseEnvText = (value: string): ParsedEnv => {
  const env: Record<string, string> = {}
  const invalid: string[] = []
  for (const line of value.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const index = trimmed.indexOf('=')
    if (index <= 0) {
      invalid.push(trimmed)
      continue
    }
    const key = trimmed.slice(0, index).trim()
    if (!ENV_KEY.test(key)) {
      invalid.push(trimmed)
      continue
    }
    env[key] = trimmed.slice(index + 1)
  }
  return { env, invalid }
}

export const formatEnvText = (env: Record<string, string>): string =>
  Object.entries(env)
    .map(([key, value]) => `${key}=${value}`)
    .join('\n')

/**
 * Paths that appear on the launcher command line and prove process ownership.
 * Only path-like argv tokens count, so flags, ports and engine names do not mark a
 * process, and a file the launcher never receives cannot be used as evidence.
 * `{cwd}` expands to the effective working directory. A command line without any
 * path falls back to the executable path recorded at launch.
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

export interface ValidationSnapshot extends SettingsSnapshot {
  ok: boolean
  issues: string[]
}

export interface SaveSnapshot {
  settings: StrataSettings
  issues: string[]
  path: string
  exists: boolean
}

export interface ProbeResult {
  ok: boolean
  models: string[]
  error?: string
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
