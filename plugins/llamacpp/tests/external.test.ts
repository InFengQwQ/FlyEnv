import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'
import {
  externalBackend,
  externalRuntime,
  registeredDirs,
  runtimeVersionReg,
  serverBinName
} from '../fork/external'

const deps = (files: string[], version: string | undefined = '', errors = false) => ({
  readdir: async () => {
    if (errors) throw Error('denied')
    return files
  },
  version: async () => {
    if (errors) throw Error('failed')
    return version
  }
})

test('version regex reads the group the host probe expects', () => {
  const sample = 'version: 1.2.3 (build 456, commit 0f1e2d3)\r\nbuilt with MSVC'
  assert.equal(runtimeVersionReg.exec(sample)?.[2], '1.2.3')
  assert.equal(runtimeVersionReg.exec('no version here'), null)
})

test('version comes from the host probe and falls back to the folder name', async () => {
  const item = { bin: join(resolve('llama-build'), 'llama-server'), path: resolve('llama-build') }
  assert.equal((await externalRuntime(item, deps([], '1.2.3'))).version, '1.2.3')
  assert.equal((await externalRuntime(item, deps([], undefined))).version, 'llama-build')
})

test('backend follows the compiler output shipped next to the server', () => {
  assert.equal(
    externalBackend(['ggml-base.dll', 'ggml-cuda.dll', 'llama.dll'], {
      platform: 'windows',
      arch: 'x64'
    }),
    'cuda'
  )
  assert.equal(
    externalBackend(['libggml-vulkan.so', 'libggml.so'], { platform: 'linux', arch: 'x64' }),
    'vulkan'
  )
  assert.equal(externalBackend(['ggml-cpu.dll'], { platform: 'windows', arch: 'x64' }), 'cpu')
  assert.equal(externalBackend([], { platform: 'macos', arch: 'arm64' }), 'metal')
})

test('only absolute custom version directories are scanned', () => {
  const dir = resolve('custom-llama')
  const input = {
    'llama-cpp': { dirs: [dir, 'relative/path', 42, '', `${dir}\u0000`, dir] }
  }
  const dirs = registeredDirs(input)
  assert.deepEqual(dirs, [dir])
  assert.deepEqual(registeredDirs(undefined), [])
  assert.deepEqual(registeredDirs({ 'llama-cpp': { dirs: 'not-an-array' } }), [])
})

test('registered directories require the plugin flag as the setup key', () => {
  const dir = resolve('custom-llama')
  assert.deepEqual(registeredDirs({ llama: { dirs: [dir] } }), [])
  assert.deepEqual(registeredDirs({ 'llama-cpp': { dirs: [dir] } }), [dir])
})

test('external runtimes are marked so managed-runtime actions stay off them', async () => {
  const item = {
    bin: join(resolve('llama-build'), 'bin', 'llama-server.exe'),
    path: resolve('llama-build')
  }
  const runtime = await externalRuntime(item, deps(['ggml-cuda.dll'], '1.2.3', false), {
    platform: 'windows',
    arch: 'x64'
  })
  assert.equal(runtime.external, true)
  assert.equal(runtime.typeFlag, 'llama-cpp')
  assert.equal(runtime.version, '1.2.3')
  assert.equal(runtime.flag, 'cuda')
  assert.equal(runtime.bin, item.bin)
  assert.equal(runtime.path, item.path)
  assert.equal(runtime.enable, true)
  assert.equal(runtime.run, false)
})

test('a build that cannot be probed still lists under its folder name', async () => {
  const item = { bin: join(resolve('llama-old'), 'llama-server'), path: resolve('llama-old') }
  const runtime = await externalRuntime(item, deps([], '', true), {
    platform: 'linux',
    arch: 'x64'
  })
  assert.equal(runtime.version, 'llama-old')
  assert.equal(runtime.flag, 'cpu')
})

test('server binary name follows the host platform', () => {
  assert.equal(serverBinName({ platform: 'windows', arch: 'x64' }), 'llama-server.exe')
  assert.equal(serverBinName({ platform: 'macos', arch: 'arm64' }), 'llama-server')
  assert.equal(serverBinName({ platform: 'linux', arch: 'arm64' }), 'llama-server')
})

test('directory dedupe uses the platform path case rules', () => {
  const dir = resolve('custom-llama')
  const dirs = registeredDirs({ 'llama-cpp': { dirs: [dir, dir.toUpperCase()] } })
  assert.equal(dirs.length, process.platform === 'win32' ? 1 : 2)
})
