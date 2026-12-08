import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  DEFAULT_HEALTH_PATH,
  DEFAULT_PORT,
  DEFAULT_READY_TIMEOUT_SECONDS,
  applyPlaceholders,
  buildArgs,
  defaultSettings,
  formatEnvText,
  healthUrl,
  normalizeSettings,
  ownershipMarkers,
  parseArgsText,
  parseEnvText,
  settingsIssues
} from '../shared/settings'

test('defaults describe a local Strata server on 8080', () => {
  const settings = defaultSettings()
  assert.equal(settings.port, DEFAULT_PORT)
  assert.equal(settings.healthPath, DEFAULT_HEALTH_PATH)
  assert.equal(settings.readyTimeoutSeconds, DEFAULT_READY_TIMEOUT_SECONDS)
  assert.equal(settings.label, 'Strata')
  assert.deepEqual(settings.args, [])
  assert.deepEqual(settings.env, {})
})

test('normalization accepts editor strings and rejects out-of-range values', () => {
  const settings = normalizeSettings({
    command: '  C:\\PolyStrata\\python.exe  ',
    args: 'serve/server.py\n--engine\nstrata\n\n',
    port: '70000',
    healthPath: 'v1/models',
    readyTimeoutSeconds: 1,
    label: '   ',
    env: { APPDATA: 'D:\\appdata', ignored: 4 }
  })
  assert.equal(settings.command, 'C:\\PolyStrata\\python.exe')
  assert.deepEqual(settings.args, ['serve/server.py', '--engine', 'strata'])
  assert.equal(settings.port, DEFAULT_PORT)
  assert.equal(settings.healthPath, DEFAULT_HEALTH_PATH)
  assert.equal(settings.readyTimeoutSeconds, DEFAULT_READY_TIMEOUT_SECONDS)
  assert.equal(settings.label, 'Strata')
  assert.deepEqual(settings.env, { APPDATA: 'D:\\appdata' })
  assert.equal(normalizeSettings({ port: '9090' }).port, 9090)
})

test('placeholders expand port, model and cwd before launch', () => {
  const settings = {
    ...defaultSettings(),
    port: 8090,
    model: 'F:\\models\\m.gguf',
    cwd: 'D:\\PolyStrata\\terminal'
  }
  assert.equal(applyPlaceholders('--port', settings), '--port')
  assert.equal(applyPlaceholders('{port}', settings), '8090')
  assert.deepEqual(buildArgs({ ...settings, args: ['--port', '{port}', '{model}', '{cwd}'] }), [
    '--port',
    '8090',
    'F:\\models\\m.gguf',
    'D:\\PolyStrata\\terminal'
  ])
  assert.equal(healthUrl(settings), 'http://127.0.0.1:8090/v1/models')
})

test('argument and environment editors round-trip without losing spaces', () => {
  assert.deepEqual(parseArgsText('--config\nF:\\Strata Models\\a.json\n'), [
    '--config',
    'F:\\Strata Models\\a.json'
  ])
  const parsed = parseEnvText(
    'APPDATA=D:\\PolyStrata\\appdata\n# comment\nLOCALAPPDATA=D:\\PolyStrata\\localappdata\nbad line\n=empty\n'
  )
  assert.deepEqual(parsed.env, {
    APPDATA: 'D:\\PolyStrata\\appdata',
    LOCALAPPDATA: 'D:\\PolyStrata\\localappdata'
  })
  assert.deepEqual(parsed.invalid, ['bad line', '=empty'])
  assert.equal(
    formatEnvText(parsed.env),
    'APPDATA=D:\\PolyStrata\\appdata\nLOCALAPPDATA=D:\\PolyStrata\\localappdata'
  )
})

test('issues cover the values the service start must reject', () => {
  const missing = settingsIssues(defaultSettings())
  assert.deepEqual(
    missing.map((issue) => issue.code),
    ['commandMissing']
  )
  const incomplete = settingsIssues({
    ...defaultSettings(),
    command: 'C:\\python.exe',
    args: ['--model', '{model}'],
    env: { 'BAD KEY': '1' }
  })
  assert.deepEqual(incomplete.map((issue) => issue.code).sort(), ['envInvalid', 'modelMissing'])
  // Port, health path and timeout are clamped by normalization, so they cannot
  // reach validation in an invalid state.
  const normalized = normalizeSettings({
    command: 'C:\\python.exe',
    port: 70000,
    healthPath: 'models',
    readyTimeoutSeconds: 1
  })
  assert.deepEqual(settingsIssues(normalized), [])
})

test('ownership markers prefer unique command-line paths and fall back to the launcher', () => {
  const settings = {
    ...defaultSettings(),
    command: 'C:\\PolyStrata\\python.exe',
    config: 'D:\\PolyStrata\\strata.json',
    model: 'F:\\Strata Models\\m.gguf',
    args: ['serve/server.py', '--engine', 'strata', '--port', '{port}']
  }
  const markers = ownershipMarkers(settings)
  assert.ok(markers.includes('D:\\PolyStrata\\strata.json'))
  assert.ok(markers.includes('F:\\Strata Models\\m.gguf'))
  assert.ok(markers.includes('serve/server.py'))
  assert.ok(!markers.includes('strata'))
  assert.ok(!markers.includes('8080'))
  assert.deepEqual(
    ownershipMarkers({ ...defaultSettings(), command: 'C:\\PolyStrata\\strata.cmd' }),
    ['C:\\PolyStrata\\strata.cmd']
  )
})
