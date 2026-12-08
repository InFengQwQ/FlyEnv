import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  DEFAULT_HEALTH_PATH,
  DEFAULT_PORT,
  DEFAULT_READY_TIMEOUT_SECONDS,
  MAX_READY_TIMEOUT_SECONDS,
  MIN_READY_TIMEOUT_SECONDS,
  absolutePathIssues,
  applyPlaceholders,
  buildArgs,
  defaultSettings,
  draftSettingsIssues,
  effectiveCwd,
  formatArgsText,
  formatEnvText,
  formatInvocation,
  healthUrl,
  invocationPlan,
  normalizeLaunchState,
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

test('placeholders expand port, model, config and the effective cwd', () => {
  const settings = {
    ...defaultSettings(),
    command: 'C:\\PolyStrata\\terminal\\.venv\\Scripts\\python.exe',
    port: 8090,
    model: 'F:\\models\\m.gguf',
    config: 'D:\\PolyStrata\\strata.json',
    cwd: 'D:\\PolyStrata\\terminal'
  }
  assert.equal(applyPlaceholders('--port', settings), '--port')
  assert.equal(applyPlaceholders('{port}', settings), '8090')
  assert.equal(applyPlaceholders('{config}', settings), 'D:\\PolyStrata\\strata.json')
  assert.deepEqual(
    buildArgs({ ...settings, args: ['--port', '{port}', '{model}', '{cwd}', '{config}'] }),
    [
      '--port',
      '8090',
      'F:\\models\\m.gguf',
      'D:\\PolyStrata\\terminal',
      'D:\\PolyStrata\\strata.json'
    ]
  )
  assert.equal(healthUrl(settings), 'http://127.0.0.1:8090/v1/models')
  // An empty cwd expands to where the launcher really runs.
  assert.equal(
    applyPlaceholders('{cwd}', { ...settings, cwd: '' }),
    'C:\\PolyStrata\\terminal\\.venv\\Scripts'
  )
})

test('effective cwd follows the launcher when the configured cwd is empty', () => {
  const command = (value: string) => ({ ...defaultSettings(), command: value })
  assert.equal(
    effectiveCwd(command('C:\\PolyStrata\\terminal\\python.exe')),
    'C:\\PolyStrata\\terminal'
  )
  assert.equal(effectiveCwd(command('/opt/strata/bin/strata-poly')), '/opt/strata/bin')
  assert.equal(effectiveCwd(command('C:\\python.exe')), 'C:\\')
  assert.equal(effectiveCwd(command('/python')), '/')
  assert.equal(effectiveCwd(command('strata-poly')), '')
  assert.equal(
    effectiveCwd({ ...command('C:\\PolyStrata\\python.exe'), cwd: '  D:\\work  ' }),
    'D:\\work'
  )
})

test('invocation plan expands args for the launcher', () => {
  const settings = {
    ...defaultSettings(),
    command: 'C:\\PolyStrata\\python.exe',
    args: ['serve/server.py', '--config', '{config}', '--port', '{port}', '--dir', '{cwd}'],
    config: 'D:\\PolyStrata\\strata.json',
    port: 8090,
    env: { APPDATA: 'D:\\appdata', LOCALAPPDATA: 'D:\\localappdata' }
  }
  const plan = invocationPlan(settings)
  assert.equal(plan.command, settings.command)
  assert.equal(plan.cwd, 'C:\\PolyStrata')
  assert.deepEqual(plan.args, [
    'serve/server.py',
    '--config',
    'D:\\PolyStrata\\strata.json',
    '--port',
    '8090',
    '--dir',
    'C:\\PolyStrata'
  ])
  assert.deepEqual(plan.env, settings.env)
  assert.notEqual(plan.env, settings.env)
})

test('the copied launch line quotes tokens and changes into the working directory', () => {
  const windows = invocationPlan({
    ...defaultSettings(),
    command: 'C:\\My App\\python.exe',
    args: ['--name', "O'Brien"]
  })
  assert.equal(
    formatInvocation(windows, 'win32'),
    "Set-Location -LiteralPath 'C:\\My App'; & 'C:\\My App\\python.exe' '--name' 'O''Brien'"
  )
  const posix = invocationPlan({
    ...defaultSettings(),
    command: '/opt/my app/python',
    args: ['serve/server.py']
  })
  assert.equal(
    formatInvocation(posix, 'posix'),
    "cd '/opt/my app' && '/opt/my app/python' 'serve/server.py'"
  )
})

test('argument and environment editors round-trip without losing spaces', () => {
  assert.deepEqual(parseArgsText('--config\nF:\\Strata Models\\a.json\n'), [
    '--config',
    'F:\\Strata Models\\a.json'
  ])
  assert.equal(
    formatArgsText(['--config', 'F:\\Strata Models\\a.json']),
    '--config\nF:\\Strata Models\\a.json'
  )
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
    args: ['--model', '{model}', '--config', '{config}'],
    env: { 'BAD KEY': '1' }
  })
  assert.deepEqual(incomplete.map((issue) => issue.code).sort(), [
    'configMissing',
    'envInvalid',
    'modelMissing'
  ])
  // Port, health path and timeout are clamped by normalization, so a stored
  // settings object cannot reach validation in an invalid state.
  const normalized = normalizeSettings({
    command: 'C:\\python.exe',
    port: 70000,
    healthPath: 'models',
    readyTimeoutSeconds: 1
  })
  assert.deepEqual(settingsIssues(normalized), [])
})

test('a draft reports the invalid values normalization would have clamped', () => {
  const issues = draftSettingsIssues({
    command: 'C:\\python.exe',
    port: 70000,
    healthPath: 'v1/models',
    readyTimeoutSeconds: 1
  })
  assert.deepEqual(
    issues.map((issue) => issue.code),
    ['portInvalid', 'healthPathInvalid', 'readyTimeoutInvalid']
  )
  assert.deepEqual(
    issues.map((issue) => issue.detail),
    ['70000', 'v1/models', '1']
  )
  assert.equal(MAX_READY_TIMEOUT_SECONDS, 300)
  assert.equal(MIN_READY_TIMEOUT_SECONDS, 5)
  const invalidRange = draftSettingsIssues({
    command: 'C:\\python.exe',
    port: '0',
    readyTimeoutSeconds: MAX_READY_TIMEOUT_SECONDS + 1
  })
  assert.deepEqual(
    invalidRange.map((issue) => issue.code),
    ['portInvalid', 'readyTimeoutInvalid']
  )
  // Absent fields fall back to the defaults and are not reported.
  assert.deepEqual(draftSettingsIssues({ command: 'C:\\python.exe' }), [])
  assert.deepEqual(
    draftSettingsIssues({ command: 'C:\\python.exe', port: '8080', healthPath: '/health' }),
    []
  )
})

test('draft issues include the missing placeholders and invalid env keys', () => {
  const issues = draftSettingsIssues({
    command: 'C:\\python.exe',
    args: ['serve.py', '--model', '{model}', '--config', '{config}'],
    env: { 'BAD KEY': '1' }
  })
  assert.deepEqual(issues.map((issue) => issue.code).sort(), [
    'configMissing',
    'envInvalid',
    'modelMissing'
  ])
  assert.equal(issues.find((issue) => issue.code === 'envInvalid')?.detail, 'BAD KEY')
})

test('shell launchers are rejected before spawn', () => {
  for (const command of [
    'C:\\PolyStrata\\start.cmd',
    'C:\\PolyStrata\\start.BAT',
    'C:\\PolyStrata\\start.ps1'
  ]) {
    const issues = settingsIssues({ ...defaultSettings(), command })
    assert.deepEqual(
      issues.map((issue) => issue.code),
      ['shellLauncherUnsupported']
    )
  }
  assert.deepEqual(
    settingsIssues({ ...defaultSettings(), command: 'C:\\PolyStrata\\strata.exe' }),
    []
  )
})

test('relative launcher, working directory and referenced files are rejected', () => {
  // The platform test is supplied by the fork; these tests stay OS independent.
  const absolute = (path: string) => /^(?:\/|[A-Za-z]:[\\/])/.test(path)
  const relative = absolutePathIssues(
    {
      ...defaultSettings(),
      command: 'python.exe',
      cwd: 'work',
      args: ['--model', '{model}', '--config', '{config}'],
      model: 'models/m.gguf',
      config: 'strata.json'
    },
    absolute
  )
  assert.deepEqual(
    relative.map((issue) => issue.code),
    ['pathNotAbsolute', 'pathNotAbsolute', 'pathNotAbsolute', 'pathNotAbsolute']
  )
  assert.deepEqual(
    relative.map((issue) => issue.detail),
    ['python.exe', 'work', 'models/m.gguf', 'strata.json']
  )
  // Unreferenced files cannot affect a start and absolute paths pass.
  assert.deepEqual(
    absolutePathIssues(
      {
        ...defaultSettings(),
        command: '/opt/strata/strata-poly',
        cwd: '/opt/strata',
        model: 'models/m.gguf',
        config: 'strata.json'
      },
      absolute
    ),
    []
  )
  assert.deepEqual(absolutePathIssues(defaultSettings(), absolute), [])
})

test('ownership markers prefer unique command-line paths and fall back to the launcher', () => {
  const settings = {
    ...defaultSettings(),
    command: 'C:\\PolyStrata\\python.exe',
    config: 'D:\\PolyStrata\\strata.json',
    model: 'F:\\Strata Models\\m.gguf',
    args: [
      'serve/server.py',
      '--engine',
      'strata',
      '--port',
      '{port}',
      '--model',
      '{model}',
      '--config',
      '{config}',
      '{config}',
      '--dir',
      '{cwd}'
    ]
  }
  const markers = ownershipMarkers(settings)
  assert.ok(markers.includes('D:\\PolyStrata\\strata.json'))
  assert.ok(markers.includes('F:\\Strata Models\\m.gguf'))
  assert.ok(markers.includes('serve/server.py'))
  // {cwd} is empty, so the marker is the directory the launcher runs in.
  assert.ok(markers.includes('C:\\PolyStrata'))
  assert.ok(!markers.includes('strata'))
  assert.ok(!markers.includes('8080'))
  assert.ok(!markers.includes('--config'))
  assert.ok(!markers.includes('--dir'))
  assert.equal(markers.length, new Set(markers).size)
  assert.equal(markers.filter((marker) => marker === 'D:\\PolyStrata\\strata.json').length, 1)
  assert.deepEqual(
    ownershipMarkers({ ...defaultSettings(), command: 'C:\\PolyStrata\\strata.exe' }),
    ['C:\\PolyStrata\\strata.exe']
  )
  // A file the launcher never receives cannot prove ownership.
  assert.deepEqual(
    ownershipMarkers({
      ...defaultSettings(),
      command: 'C:\\PolyStrata\\strata.exe',
      config: 'D:\\PolyStrata\\strata.json',
      model: 'F:\\Strata Models\\m.gguf'
    }),
    ['C:\\PolyStrata\\strata.exe']
  )
  assert.deepEqual(ownershipMarkers(defaultSettings()), [])
})

test('launch records keep the spawned settings and their own markers', () => {
  const settings = normalizeSettings({
    command: '/opt/strata/strata-poly',
    args: ['--port', '{port}', '--config', '{config}'],
    port: 8090,
    config: '/opt/strata/strata.json'
  })
  const state = normalizeLaunchState({
    pid: '4242',
    settings,
    markers: ['/opt/strata/strata.json']
  })
  assert.deepEqual(state, {
    pid: '4242',
    settings,
    markers: ['/opt/strata/strata.json']
  })
  // Values are normalized on read, so a hand-edited port cannot leak into a launch.
  assert.equal(
    normalizeLaunchState({ pid: '1', markers: ['/a'], settings: { port: 70000 } })?.settings?.port,
    DEFAULT_PORT
  )
})

test('legacy launch records stay usable and identity-less records are discarded', () => {
  // A record written before snapshots existed has no settings; it must keep working.
  const legacy = normalizeLaunchState({ pid: ' 99 ', markers: [' /opt/strata/strata-poly ', ''] })
  assert.deepEqual(legacy, { pid: '99', markers: ['/opt/strata/strata-poly'] })
  assert.equal(legacy?.settings, undefined)
  assert.equal(normalizeLaunchState({ markers: ['/opt/strata/strata-poly'] }), undefined)
  assert.equal(normalizeLaunchState({ pid: '7', markers: [] }), undefined)
  assert.equal(normalizeLaunchState({ pid: '7', markers: 'nope' }), undefined)
  assert.equal(normalizeLaunchState(undefined), undefined)
  assert.equal(normalizeLaunchState('7'), undefined)
})
