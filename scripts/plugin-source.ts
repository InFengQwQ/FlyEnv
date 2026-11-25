import crypto from 'node:crypto'
import http from 'node:http'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import fs from 'fs-extra'
import { buildPlugin, packPlugin } from './plugin-builder'
import {
  validatePluginManifest,
  type FlyEnvPluginCatalog,
  type FlyEnvPluginManifest
} from '../src/shared/plugin/PluginManifest'

// Publishes the fork's patched plugins as a third-party source. The catalog drops a
// source entry whose id the official registry already provides, so each build gets a
// `-fork` id while keeping the upstream module unchanged. List only plugins the fork
// actually patches; everything else stays on the official source.
//
//   node --import tsx scripts/plugin-source.ts --serve
//   node --import tsx scripts/plugin-source.ts --publish \
//     --base-url=https://raw.githubusercontent.com/<owner>/<repo>/<branch>/
const PLUGINS = ['llamacpp']
const BRANCH = 'plugin-source'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const args = process.argv.slice(2)
const valueOf = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1]
const port = Number(valueOf('port') ?? 47113)
const serve = args.includes('--serve')
const publish = args.includes('--publish')
const outDir = path.resolve(root, valueOf('out') ?? 'dist/plugin-source')
const baseUrl = (valueOf('base-url') ?? `http://127.0.0.1:${port}/`).replace(/\/?$/, '/')

const git = (gitArgs: string[]) =>
  execFileSync('git', ['-C', root, ...gitArgs], { encoding: 'utf8' }).trim()

async function buildSource(names: string[]) {
  await fs.emptyDir(outDir)
  const entries: FlyEnvPluginCatalog['plugins'] = []
  for (const name of names) {
    const packageRoot = path.join(outDir, 'package', name)
    await buildPlugin(name, { outputRoot: packageRoot })

    const manifestPath = path.join(packageRoot, 'plugin.json')
    const manifest = (await fs.readJson(manifestPath)) as FlyEnvPluginManifest
    manifest.id = `${manifest.id}-fork`
    validatePluginManifest(manifest)
    await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n')

    const archiveName = `${manifest.id}-${manifest.version}.flyenv-plugin`
    const archive = path.join(outDir, archiveName)
    await packPlugin(packageRoot, archive)
    const sha256 = crypto
      .createHash('sha256')
      .update(await fs.readFile(archive))
      .digest('hex')

    entries.push({
      apiVersion: manifest.apiVersion,
      id: manifest.id,
      name: manifest.name,
      version: manifest.version,
      ...(manifest.description ? { description: manifest.description } : {}),
      ...(manifest.author ? { author: manifest.author } : {}),
      ...(manifest.homepage ? { homepage: manifest.homepage } : {}),
      ...(manifest.icon ? { icon: manifest.icon } : {}),
      module: manifest.module,
      ...(manifest.module.platform ? { platforms: manifest.module.platform } : {}),
      artifact: { url: `${baseUrl}${archiveName}`, sha256 }
    })
    console.log(`Package: ${archiveName} (${manifest.id}@${manifest.version})`)
  }
  await fs.remove(path.join(outDir, 'package'))
  const registry: FlyEnvPluginCatalog = { schemaVersion: 1, plugins: entries }
  await fs.writeJson(path.join(outDir, 'registry.json'), registry, { spaces: 2 })
  return entries.map((entry) => `${entry.id}-${entry.version}.flyenv-plugin`)
}

function publishSource(files: string[]) {
  // Reproducibility: a package built from a dirty tree cannot be traced to a commit.
  if (git(['status', '--porcelain'])) {
    throw new Error('Commit or stash changes before publishing the plugin source')
  }
  const commit = git(['rev-parse', '--short', 'HEAD'])
  const run = (gitArgs: string[]) =>
    execFileSync('git', ['-C', outDir, ...gitArgs], { stdio: 'pipe', encoding: 'utf8' })
  if (!fs.existsSync(path.join(outDir, '.git'))) run(['init', '-b', BRANCH])
  run(['add', 'registry.json', ...files])
  run(['commit', '-m', `plugin source ${commit} ${new Date().toISOString()}`])
  const remote = git(['remote', 'get-url', 'origin'])
  run(['push', remote, `${BRANCH}:${BRANCH}`, '--force'])
  console.log(`Published ${BRANCH} at ${commit} -> ${remote}`)
}

function serveSource() {
  const types: Record<string, string> = {
    '.json': 'application/json',
    '.flyenv-plugin': 'application/octet-stream'
  }
  const server = http.createServer((request, response) => {
    const name = path.basename(decodeURIComponent((request.url ?? '/').split('?')[0]))
    const file = path.join(outDir, name)
    if (!name || path.dirname(file) !== outDir) {
      response.writeHead(404).end()
      return
    }
    fs.readFile(file)
      .then((content) => {
        response.writeHead(200, {
          'content-type': types[path.extname(file)] ?? 'application/octet-stream',
          'content-length': content.length,
          'cache-control': 'no-store'
        })
        response.end(content)
      })
      .catch(() => response.writeHead(404).end())
  })
  server.listen(port, '127.0.0.1', () => {
    console.log(`Source: ${baseUrl}registry.json`)
    console.log(`Serving ${outDir} on 127.0.0.1:${port}; Ctrl+C stops it.`)
  })
}

const files = await buildSource(PLUGINS)
if (publish) publishSource(files)
if (serve) serveSource()
