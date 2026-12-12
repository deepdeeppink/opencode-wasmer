import { bundled } from '@opencode/core/models-dev/bundled'
import { gzipSync, gunzipSync } from 'node:zlib'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { providers } from '../providers.mjs'

// The distribution embeds >10,000 models, including ones whose APIs are not
// available to this sandbox. Keep upstream's compiled schema and pricing data.
const allowed = new Set(Object.keys(providers))
const models = JSON.parse(gunzipSync(Buffer.from(bundled.base, 'base64')))
const filtered = models.filter((item) => allowed.has(item.info.id))
for (const item of filtered) {
  const activeChat = (model) => model.status !== 'deprecated' && model.type === 'chat'
  item.models = item.models.filter(activeChat)
  if (item.speeds) item.speeds = item.speeds.filter(activeChat)
}
if (filtered.length !== allowed.size) throw new Error('Unexpected OpenCode provider snapshot')
const subset = {
  base: gzipSync(JSON.stringify(filtered)).toString('base64'),
  dateCosts: bundled.dateCosts.filter((price) => allowed.has(price.providerID)),
}

// @opencode/core publishes split ESM chunks. Follow the re-export instead of
// depending on a generated chunk hash. Leave the actual catalog loader intact.
const entry = import.meta.resolve('@opencode/core/models-dev/bundled')
const source = await readFile(new URL(entry), 'utf8')
const link = source.match(/import\s*\{\s*(\w+)\s*\}\s*from\s*"([^"]+)"/)
if (!link) throw new Error('Cannot locate OpenCode model snapshot')
const chunk = fileURLToPath(new URL(link[2], entry))
export const catalog = {
  name: 'supported-providers',
  setup(build) {
    build.onLoad({ filter: /\/chunks\/project-[^/]+\.js$/ }, (args) => {
      if (args.path === chunk) return { contents: 'export const ' + link[1] + ' = ' + JSON.stringify(subset) }
    })
  },
}
