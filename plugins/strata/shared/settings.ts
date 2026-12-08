export const DEFAULT_PORT = 8080
export const DEFAULT_HEALTH_PATH = '/v1/models'
export const DEFAULT_READY_TIMEOUT_SECONDS = 300
const MIN_READY_TIMEOUT_SECONDS = 5
// The host abandons a start request after 360 seconds; leave room for spawn and cleanup.
const MAX_READY_TIMEOUT_SECONDS = 300

export interface StrataSettings {
  /** Executable that starts the server (strata-poly.exe, python.exe, ...). */
  command: string
  /** Arguments, one per line in the editor. Supports {port}, {model} and {cwd}. */
  args: string[]
  /** Working directory for the launcher. Empty means the command's directory. */
  cwd: string
  /** HTTP port of the server; substituted into {port}. */
  port: number
  /** Optional model file; substituted into {model}. */
  model: string
  /** Optional config file the launcher reads; also used as an ownership marker. */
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

type SettingsIssueCode = 'commandMissing' | 'envInvalid' | 'modelMissing'

export interface SettingsIssue {
  code: SettingsIssueCode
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

/**
 * Issues that normalization cannot rule out: it clamps the numeric/text fields
 * to their defaults, but it keeps environment keys and does not invent a model.
 */
export const settingsIssues = (settings: StrataSettings): SettingsIssue[] => {
  const issues: SettingsIssue[] = []
  if (!settings.command) issues.push({ code: 'commandMissing' })
  for (const key of Object.keys(settings.env)) {
    if (!ENV_KEY.test(key)) issues.push({ code: 'envInvalid', detail: key })
  }
  if (settings.args.some((arg) => arg.includes('{model}')) && !settings.model) {
    issues.push({ code: 'modelMissing' })
  }
  return issues
}

export const applyPlaceholders = (arg: string, settings: StrataSettings): string =>
  arg
    .replace(/\{port\}/g, `${settings.port}`)
    .replace(/\{model\}/g, settings.model)
    .replace(/\{cwd\}/g, settings.cwd)

export const buildArgs = (settings: StrataSettings): string[] =>
  settings.args.map((arg) => applyPlaceholders(arg, settings))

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

/** Paths that appear on the launcher command line and prove process ownership. */
export const ownershipMarkers = (settings: StrataSettings): string[] => {
  const markers = [settings.config, settings.model].filter(Boolean)
  for (const arg of buildArgs(settings)) {
    if (!arg || arg.startsWith('-')) continue
    if (arg.includes('/') || arg.includes('\\')) markers.push(arg)
  }
  const unique = [...new Set(markers.map((item) => item.trim()).filter(Boolean))]
  return unique.length ? unique : [settings.command].filter(Boolean)
}
