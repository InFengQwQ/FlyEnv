# Strata plugin

Runs Strata's OpenAI-compatible inference server as a FlyEnv service and in the tray. The
plugin ships no runtime and no model; it starts the Strata install that is already on this
PC.

## What the plugin builds

```
<install>\terminal\current\python\python.exe -m serve.server --engine strata
  --config <run config> --host <address> --port <port> <extra arguments>
```

The working directory is the install folder (`terminal\current`). The head of the command
is written by the plugin; only the extra arguments come from the settings page.

## Settings

Settings are stored in `<FlyEnv data>/server/strata/settings.json` and edited on the
**Settings** tab.

| Field | Meaning |
| --- | --- |
| Listen address | Passed as `--host`; default `127.0.0.1`. Any address other than loopback needs `--api-key` |
| Port | Passed as `--port`, 1-65535; readiness is probed on `127.0.0.1:<port>` |
| Run config | The `strata-<model>.json` passed as `--config`. Strata's setup writes one per prepared model into the install folder; the plugin lists those, and Browse takes any other path. The last path is remembered |
| Extra arguments | Appended after the plugin's options |

The health path stays in `settings.json` (default `/v1/models`, must start with `/`; any 2xx
response means ready); it has no field on the page.

The interpreter and the working directory are not settings: they follow from the install
that holds the chosen run config (`<root>\strata-*.json` implies `<root>\terminal\current`).
Changing the config path is enough to move the service.

The run configs stay on disk: setup rewrites `strata-<model>.json` in place and keeps the
previous file as `strata-<model>.json.bak`. Only names setup writes (`strata-*.json`) are
listed; other JSON files in the install folder, such as the Control bundle's `BUNDLE.json`,
are not run configs.

## Lifecycle

- **Start** validates the settings and checks that the interpreter, the `serve` package,
  the run config and the port are usable, truncates the logs, spawns the server and polls
  the health path until it answers 2xx or the ready timeout expires. After readiness it
  writes `launch.json` with the exact command, arguments, cwd, port and ownership markers.
  A process that exits during startup is reported with the tail of its stderr or stdout,
  and a failed start is stopped and cleaned up.
- **Stop** uses the launch snapshot, not the current settings file: the recorded command,
  working directory, PID and markers locate the process tree. `launch.json` is dropped once
  the host confirmed a kill; a stop that matched nothing keeps it, together with the PID
  file, for a retry.
- **Status** also comes from the snapshot, so saving a different config or port while the
  service runs does not make the service page pretend the new configuration is active.
  When a start never reached readiness, the PID file left behind still identifies the tree.
  The Settings tab shows when a restart is required.
- **Logs** are `<FlyEnv data>/server/strata/logs/strata-out.log` and `strata-error.log`, and
  both are truncated on every start.

## Verification

```bash
yarn plugin:test strata
node --import tsx --test plugins/strata/tests/settings.test.ts
```

`plugin:test` builds the package and checks the manifest and fork contract. To exercise the
service lifecycle against a real install, start the dev app:

```bash
yarn plugin:dev strata
```
