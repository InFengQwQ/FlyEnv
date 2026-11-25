import { basename, dirname, isAbsolute, resolve } from 'node:path'
import type { SoftInstalled } from '@shared/app'
import type { RuntimeBackend, RuntimeHost } from '../shared/types'

/** A runtime found in a host-registered directory instead of the managed runtime root. */
export type ExternalRuntime = SoftInstalled & { external: true }

export interface ExternalRuntimeDeps {
  readdir(path: string): Promise<string[]>
  version(bin: string): Promise<string | undefined>
}

const currentHost = (): RuntimeHost => ({
  platform:
    process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'macos' : 'linux',
  arch: process.arch === 'arm64' ? 'arm64' : 'x64'
})

export const serverBinName = (host?: RuntimeHost) =>
  (host ?? currentHost()).platform === 'windows' ? 'llama-server.exe' : 'llama-server'

/**
 * Unmanaged builds print `version: 1.2.3 (build 456, ...)`; versionBinVersion reads
 * group 2, the same contract host modules use for their own version probes.
 */
export const runtimeVersionReg = /(version:\s*)([^\s(]+)/

/** Custom version directories written by the host; anything malformed is ignored. */
export const registeredDirs = (setup: unknown): string[] => {
  const dirs = (setup as { 'llama-cpp'?: { dirs?: unknown } } | undefined)?.['llama-cpp']?.dirs
  if (!Array.isArray(dirs)) return []
  const foldCase = process.platform === 'win32'
  const result: string[] = []
  const seen = new Set<string>()
  for (const dir of dirs) {
    if (typeof dir !== 'string' || !isAbsolute(dir) || /[\x00-\x1f]/.test(dir)) continue
    const path = resolve(dir)
    const key = foldCase ? path.toLowerCase() : path
    if (seen.has(key)) continue
    seen.add(key)
    result.push(path)
  }
  return result
}

const hasBackendFiles = (files: string[], backend: string) =>
  files.some((file) => {
    const name = file.toLowerCase()
    return name.includes(`ggml-${backend}`) || name.includes(`ggml_${backend}`)
  })

/**
 * Unmanaged builds do not declare their backend, but the compiler output next to the
 * server does. CPU is forced to zero GPU layers during launch, so guessing wrong here
 * would silently disable an existing CUDA/Vulkan runtime.
 */
export const externalBackend = (files: string[], host?: RuntimeHost): RuntimeBackend => {
  if (hasBackendFiles(files, 'cuda')) return 'cuda'
  if (hasBackendFiles(files, 'vulkan')) return 'vulkan'
  return (host ?? currentHost()).platform === 'macos' ? 'metal' : 'cpu'
}

export const externalRuntime = async (
  item: { bin: string; path: string },
  deps: ExternalRuntimeDeps,
  host?: RuntimeHost
): Promise<ExternalRuntime> => {
  const [files, version] = await Promise.all([
    deps.readdir(dirname(item.bin)).catch(() => []),
    deps.version(item.bin).catch(() => undefined)
  ])
  return {
    typeFlag: 'llama-cpp' as SoftInstalled['typeFlag'],
    version: version || basename(item.path) || 'unknown',
    bin: item.bin,
    path: item.path,
    num: null,
    enable: true,
    run: false,
    running: false,
    flag: externalBackend(files, host),
    external: true
  }
}
