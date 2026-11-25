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

// The fork keeps its fix under plugins/llamacpp with the upstream id. This script
// builds the same sources into a package with its own id so it can be offered by a
// third-party source: the catalog drops any source entry whose id the official
// registry already provides, so a local build cannot reuse `llama-cpp`.
//
//   node --import tsx scripts/plugin-source.ts --serve
//   node --import tsx scripts/plugin-source.ts --publish \
//     --base-url=https://raw.githubusercontent.com/<owner>/<repo>/<branch>/
const PLUGIN = 'llamacpp'
const SOURCE_ID = 'llama-cpp-fork'
const BRANCH = 'plugin-source'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const args = process.argv.slice(2)
const valueOf = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1]
const port = Number(valueOf('port') ?? 47113)
const serve = args.includes('--serve')
const publish = args.includes('--publish')
const outDir = path.resolve(root, valueOf('out') ?? 'dist/plugin-source')
const baseUrl = (valueOf('base-url') ?? `http://127.0.0.1:${port}/`).replace(/\/?$/, '/')

async function buildSource() {
  const packageRoot = path.join(outDir, 'package')
  await buildPlugin(PLUGIN, { outputRoot: packageRoot })

  const manifestPath = path.join(packageRoot, 'plugin.json')
  const manifest = (await fs.readJson(manifestPath)) as FlyEnvPluginManifest
  manifest.id = SOURCE_ID
  validatePluginManifest(manifest)
  await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n')

  const archiveName = `${SOURCE_ID}-${manifest.version}.flyenv-plugin`
  const archive = path.join(outDir, archiveName)
  await packPlugin(packageRoot, archive)
  const sha256 = crypto
    .createHash('sha256')
    .update(await fs.readFile(archive))
    .digest('hex')

  const entry: FlyEnvPluginCatalog['plugins'][number] = {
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
  }
  const registry: FlyEnvPluginCatalog = { schemaVersion: 1, plugins: [entry] }
  await fs.writeJson(path.join(outDir, 'registry.json'), registry, { spaces: 2 })
  return { manifest, archive, archiveName }
}

function publishSource(files: string[]) {
  const git = (gitArgs: string[]) =>
    execFileSync('git', ['-C', outDir, ...gitArgs], { stdio: 'pipe', encoding: 'utf8' })
  if (!fs.existsSync(path.join(outDir, '.git'))) git(['init', '-b', BRANCH])
  git(['add', ...files])
  git(['commit', '-m', `plugin source ${new Date().toISOString()}`])
  const remote = execFileSync('git', ['-C', root, 'remote', 'get-url', 'origin'], {
    encoding: 'utf8'
  }).trim()
  git(['push', remote, `${BRANCH}:${BRANCH}`, '--force'])
  console.log(`Published ${BRANCH} -> ${remote}`)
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

const { manifest, archive, archiveName } = await buildSource()
console.log(`Package: ${archive} (${manifest.id}@${manifest.version})`)
if (publish) publishSource(['registry.json', archiveName])
if (serve) serveSource()
