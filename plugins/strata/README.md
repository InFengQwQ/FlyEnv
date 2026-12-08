# Strata plugin

Runs a Strata-family inference server as a FlyEnv service and in the tray. The plugin
ships no runtime and no model; point it at an existing launcher.

It manages:

- the launcher executable (`command`)
- one argument per line (`args`), with `{port}`, `{model}` and `{cwd}` substituted before launch
- the working directory (`cwd`) and extra environment variables (`env`)
- the HTTP port and the health path used to decide readiness
- the process tree and the stdout/stderr logs

## Settings

Settings are stored in `<FlyEnv data>/server/strata/settings.json` and edited on the
**Server settings** tab. A missing file is not an error: the form shows the defaults and the
service list stays empty until a saved launcher exists.

| Field | Meaning |
| --- | --- |
| Launcher | Executable that starts the server |
| Arguments | One argument per line; `{port}`, `{model}` and `{cwd}` are substituted |
| Working directory | Directory the launcher runs in; empty means the launcher's directory |
| Port | HTTP port, 1-65535; readiness is probed on `127.0.0.1:<port>` |
| Model file | Optional path, available as `{model}`; required if an argument uses it |
| Config file | Optional launcher config; also an ownership marker when stopping |
| Environment variables | One `KEY=VALUE` per line; `#` lines are ignored |
| Health path | Default `/v1/models`, must start with `/`; any 2xx response means ready |
| Ready timeout | Default 300 seconds, allowed range 5-300 |
| Instance label | Name shown in the service list |

## PolyStrata example

For a PolyStrata checkout whose `terminal/` directory contains `serve/server.py` and a
generated `strata-<model>.json`:

| Field | Value |
| --- | --- |
| Launcher | `<PolyStrata>/terminal/.venv/Scripts/python.exe` (Windows) or `<PolyStrata>/terminal/.venv/bin/python` |
| Working directory | `<PolyStrata>/terminal` |
| Port | `8080` |
| Config file | `<PolyStrata>/terminal/strata-<model>.json` |
| Environment variables | `APPDATA=<PolyStrata>/appdata` and `LOCALAPPDATA=<PolyStrata>/localappdata` |

Arguments, one per line:

```
serve/server.py
--engine
strata
--config
<PolyStrata>/terminal/strata-<model>.json
--port
{port}
```

The health path stays at `/v1/models`. The config path appears both as an argument and in
the Config file field: the launcher reads it, and the plugin uses it to recognise the
running process.

## Lifecycle

- **Start** validates the settings and checks that the launcher, working directory, config
  and model paths exist, then checks that the port is free. It truncates the logs, spawns
  the launcher, records the PID, and polls the health path until it answers 2xx or the ready
  timeout expires. A process that exits during startup is reported with the tail of its
  stderr or stdout, and a failed start is stopped and cleaned up.
- **Stop** goes through FlyEnv's shared service stop: the PID file and the ownership markers
  (config, model and path arguments) locate the process tree, which is terminated before
  the PID file and `launch.json` are removed.
- **Logs** are `<FlyEnv data>/server/strata/logs/strata-out.log` and `strata-error.log`, and
  both are truncated on every start. Any log the launcher writes itself is not managed by
  the plugin.

## Verification

```bash
yarn plugin:test strata
node --import tsx --test plugins/strata/tests/settings.test.ts
```

`plugin:test` builds the package and checks the manifest and fork contract. To exercise the
service lifecycle against a real launcher, start the dev app:

```bash
yarn plugin:dev strata
```

It requires the repository's normal dependency setup.
