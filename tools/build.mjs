import { catalog } from './catalog.mjs'
import { packages } from '../packages.mjs'
import { gzipSync } from 'node:zlib'
import { build } from 'esbuild'
import { mkdir, readFile, writeFile, access } from 'node:fs/promises'
import path from 'node:path'
import { createHash } from 'node:crypto'

await mkdir('dist', { recursive: true })
const exists = (file) =>
  access(file).then(
    () => true,
    () => false,
  )
async function download(url) {
  const response = await fetch(url)
  if (!response.ok) throw new Error('Download failed: ' + url + ' HTTP ' + response.status)
  return Buffer.from(await response.arrayBuffer())
}
for (const [name, sha] of Object.entries(packages)) {
  const file = 'dist/' + name + '.webc'
  const saved = await exists(file)
  const data = saved
    ? await readFile(file)
    : await download('https://cdn.wasmer.io/webcimages/' + sha + '.webc')
  if (createHash('sha256').update(data).digest('hex') !== sha) throw new Error('Bad checksum: ' + name)
  if (!saved) await writeFile(file, data)
}
if (!(await exists('dist/web.bin'))) await import('./extract-web.mjs')
await build({
  entryPoints: ['guest/main.mjs'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node24',
  outfile: 'dist/opencode.cjs',
  logLevel: 'info',
  legalComments: 'linked',
  define: { 'import.meta.url': '"file:///workspace/app/opencode.cjs"' },
  alias: { 'jsonc-parser': 'jsonc-parser/lib/esm/main.js', 'node:sqlite': path.resolve('guest/sqlite.cjs') },
  // Optional native integrations are not executable for wasm32-wasi.
  external: [
    'node-gyp/bin/node-gyp.js',
    '@anthropic-ai/claude-agent-sdk',
    'bun',
    'bun:*',
    '@ff-labs/*',
    '@opencode/pty',
    '@lydell/node-pty',
    '@silvia-odwyer/photon-node',
    'bun-pty',
    '@opentui/*',
  ],
  plugins: [
    catalog,
    {
      name: 'wasix',
      setup(build) {
        build.onLoad({ filter: /fff\.node\.js$/ }, async ({ path }) => {
          // Select the upstream fallback when FFF is unavailable, without TLA in CommonJS.
          const source = await readFile(path, 'utf8')
          return { contents: source.replace(/var \{ FileFinder \} = await .*;/, 'var FileFinder;') }
        })
      },
    },
  ],
})

for (const name of ['opencode.cjs', 'edge.webc', 'coreutils.webc', 'bash.webc']) {
  const file = 'dist/' + name
  await writeFile(file + '.gz', gzipSync(await readFile(file), { level: 4 }))
}
