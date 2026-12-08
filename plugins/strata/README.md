# Strata plugin

Runs a Strata-family inference server as a FlyEnv service and in the tray. The plugin
ships no runtime and no model; point it at an existing launcher.

It manages:

- the launcher executable (`command`)
- one argument per line (`args`), with `{port}`, `{model}`, `{cwd}` and `{config}` substituted before launch
- the working directory (`cwd`) and extra environment variables (`env`)
- the HTTP port and the health path used to decide readiness
- the process tree, a launch snapshot, and the stdout/stderr logs

## Settings

Settings are stored in `<FlyEnv data>/server/strata/settings.json` and edited on the
**Server settings** tab. A missing file is not an error: the form shows the defaults, or the
live launch snapshot when an instance is still running, and saving creates the file.

The plugin does not scan installation directories, so the service header hides the custom
version directory entry. Point the launcher at an existing binary on this tab instead.

| Field | Meaning |
| --- | --- |
| Launcher | Absolute path to the executable that starts the server; `.cmd`, `.bat` and `.ps1` are rejected |
| Arguments | One argument per line; `{port}`, `{model}`, `{cwd}` and `{config}` are substituted |
| Working directory | Absolute directory the launcher runs in; empty means the launcher's directory |
| Port | HTTP port, 1-65535; readiness is probed on `127.0.0.1:<port>` |
| Model file | Optional absolute path, available as `{model}`; required if an argument uses it |
| Config file | Optional absolute launcher config, available as `{config}` |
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

The health path stays at `/v1/models`. Reference the config through `{config}` so the
command line and the Config file field cannot drift apart.

## Lifecycle

- **Start** validates the settings and checks that the launcher, working directory, config
  and model paths exist, then checks that the port is free. It truncates the logs, spawns
  the launcher, and polls the health path until it answers 2xx or the ready timeout expires.
  After readiness it writes `launch.json` with the exact command, arguments, cwd, port and
  ownership markers that were used. A process that exits during startup is reported with
  the tail of its stderr or stdout, and a failed start is stopped and cleaned up.
- **Stop** uses the launch snapshot, not the current settings file: the recorded command,
  working directory, PID and markers locate the process tree. The stop result from the host
  is trusted as-is; `launch.json` is dropped once the host confirmed a kill, and a stop that
  matched nothing keeps it, together with the PID file, for a retry.
- **Status** also comes from the snapshot, so saving a different command or port while the
  service runs does not make the service page pretend the new configuration is active. When
  a start never reached readiness, the PID file left behind still identifies the tree. The
  Settings tab shows when a restart is required.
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
