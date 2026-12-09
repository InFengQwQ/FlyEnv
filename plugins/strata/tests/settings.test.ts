import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  DEFAULT_HEALTH_PATH,
  DEFAULT_HOST,
  DEFAULT_PORT,
  DEFAULT_READY_TIMEOUT_SECONDS,
  absolutePathIssues,
  buildArgs,
  defaultSettings,
  draftSettingsIssues,
  effectiveCwd,
  formatArgsText,
  formatInvocation,
  healthUrl,
  invocationPlan,
  managedArgIssues,
  normalizeLaunchState,
  normalizeSettings,
  ownershipMarkers,
  parseArgsText,
  settingsIssues
} from '../shared/settings'

test('defaults describe a local Strata server on 8080', () => {
  const settings = defaultSettings()
  assert.equal(settings.port, DEFAULT_PORT)
  assert.equal(settings.host, DEFAULT_HOST)
  assert.equal(settings.healthPath, DEFAULT_HEALTH_PATH)
  assert.equal(settings.readyTimeoutSeconds, DEFAULT_READY_TIMEOUT_SECONDS)
  assert.deepEqual(settings.args, [])
  assert.equal(settings.config, '')
})

test('the plugin writes the head: -m serve.server, engine, config, host and port', () => {
  const settings = normalizeSettings({
    command: 'C:\\strata\\terminal\\current\\python\\python.exe',
    cwd: 'C:\\strata\\terminal\\current',
    args: ['--parallel', '1'],
    config: 'C:\\strata\\launch\\qwen.json',
    host: '0.0.0.0',
    port: 8181
  })
  assert.deepEqual(buildArgs(settings), [
    '-m',
    'serve.server',
    '--engine',
    'strata',
    '--config',
    'C:\\strata\\launch\\qwen.json',
    '--host',
    '0.0.0.0',
    '--port',
    '8181',
    '--parallel',
    '1'
  ])
})

test('a legacy config migrates: placeholders expand, managed flags move into fields', () => {
  const settings = normalizeSettings({
    command: 'C:\\py\\python.exe',
    cwd: 'C:\\strata\\terminal',
    args: ['serve/server.py', '--config', '{config}', '--port', '{port}', '--verbose', '--host', '0.0.0.0'],
    model: 'C:\\models\\m.gguf',
    config: 'C:\\strata\\terminal\\strata-a.json',
    port: 9090
  })
  assert.deepEqual(settings.args, ['--verbose'])
  assert.equal(settings.port, 9090)
  assert.equal(settings.host, '0.0.0.0')
  assert.equal(settings.config, 'C:\\strata\\terminal\\strata-a.json')
})

test('a legacy -m serve.server head is dropped instead of running twice', () => {
  const settings = normalizeSettings({
    command: 'C:\\py\\python.exe',
    args: ['-m', 'serve.server', '-m', 'serve.server', '--engine', 'strata', '--parallel', '2'],
    config: 'C:\\strata\\launch\\qwen.json'
  })
  assert.deepEqual(settings.args, ['--parallel', '2'])
})

test('a --port in the arguments becomes the port field', () => {
  const settings = normalizeSettings({
    command: 'C:\\py\\python.exe',
    args: ['serve/server.py', '--port=8123'],
    config: 'C:\\c.json'
  })
  assert.equal(settings.port, 8123)
  assert.deepEqual(settings.args, [])
})

test('managed flags in the draft are reported, not silently dropped', () => {
  const issues = managedArgIssues({ args: ['serve/server.py', '--port', '9000'] })
  assert.deepEqual(
    issues.map((issue) => issue.code),
    ['managedArg']
  )
  assert.equal(issues[0].detail, '--port')
})

test('the run config is required and must exist as an absolute path', () => {
  const settings = defaultSettings()
  assert.ok(settingsIssues(settings).some((issue) => issue.code === 'configRequired'))
  const relative = normalizeSettings({
    command: 'C:\\py\\python.exe',
    config: 'strata-a.json'
  })
  assert.ok(
    absolutePathIssues(relative, (path) => path.startsWith('C:\\')).some(
      (issue) => issue.code === 'pathNotAbsolute' && issue.detail === 'strata-a.json'
    )
  )
})

test('listen address with spaces or empty is rejected', () => {
  assert.ok(
    draftSettingsIssues({ command: 'a.exe', config: 'C:\\c.json', host: '0.0.0.0 1' }).some(
      (issue) => issue.code === 'hostInvalid'
    )
  )
})

test('readiness always probes loopback, whatever the bind address', () => {
  const settings = normalizeSettings({ command: 'a.exe', config: 'C:\\c.json', host: '0.0.0.0', port: 8080 })
  assert.equal(healthUrl(settings), 'http://127.0.0.1:8080/v1/models')
})

test('ownership markers name the config the launcher receives', () => {
  const settings = normalizeSettings({
    command: 'C:\\py\\python.exe',
    cwd: 'C:\\strata\\terminal',
    args: ['serve/server.py'],
    config: 'C:\\strata\\terminal\\strata-a.json'
  })
  assert.ok(ownershipMarkers(settings).includes('C:\\strata\\terminal\\strata-a.json'))
})

test('numbers and timeouts normalize to their defaults', () => {
  const settings = normalizeSettings({ port: 70000, readyTimeoutSeconds: 1, healthPath: 'v1/models' })
  assert.equal(settings.port, DEFAULT_PORT)
  assert.equal(settings.readyTimeoutSeconds, DEFAULT_READY_TIMEOUT_SECONDS)
  assert.equal(settings.healthPath, DEFAULT_HEALTH_PATH)
  assert.equal(normalizeSettings({ readyTimeoutSeconds: 4000 }).readyTimeoutSeconds, DEFAULT_READY_TIMEOUT_SECONDS)
  // out of range falls back to the default, not to the bound
})

test('args and the command preview keep their shapes', () => {
  assert.deepEqual(parseArgsText(' a \n\n b '), ['a', 'b'])
  assert.equal(formatArgsText(['a', 'b']), 'a b')
  const quoted = parseArgsText('--model "C:\\a b.gguf" --parallel 1')
  assert.deepEqual(quoted, ['--model', 'C:\\a b.gguf', '--parallel', '1'])
  assert.equal(formatArgsText(quoted), '--model "C:\\a b.gguf" --parallel 1')
  const settings = normalizeSettings({ command: 'C:\\py\\python.exe', cwd: 'C:\\t', config: 'C:\\t\\c.json' })
  assert.equal(effectiveCwd(settings), 'C:\\t')
  const plan = invocationPlan(settings)
  assert.ok(formatInvocation(plan, 'win32').includes('--config'))
})

test('a launch record without identity is discarded', () => {
  assert.equal(normalizeLaunchState({ pid: '' }), undefined)
  assert.equal(normalizeLaunchState({ pid: '12', markers: [] }), undefined)
  const state = normalizeLaunchState({ pid: '12', markers: ['C:\\t\\c.json'] })
  assert.equal(state?.pid, '12')
})
