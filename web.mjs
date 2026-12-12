/**
 * Same-origin OpenCode 2.5.1 web frontend, using the original Brotli entries.
 * Mirrors packages/cli/src/services/web-ui.ts from anomalyco/opencode (MIT).
 */
import { readFileSync } from 'node:fs'
import { brotliDecompressSync } from 'node:zlib'
import { createHash } from 'node:crypto'

const archive = readFileSync(new URL('./dist/web.bin', import.meta.url))
const sha = createHash('sha256').update(archive).digest('hex')
if (sha !== '285a969fe23cf662dc10de3fba5ca24ebca7dd32b5b0583b6cf4e152b8219685')
  throw new Error('Invalid OpenCode Web 2.5.1 archive. Run npm run build.')
const body = archive.readUInt32LE(0) + 4
const files = new Map(Object.entries(JSON.parse(archive.toString('utf8', 4, body))))
const types = {
  js: 'text/javascript; charset=utf-8',
  ttf: 'font/ttf',
  woff2: 'font/woff2',
  woff: 'font/woff',
  aac: 'audio/aac',
  svg: 'image/svg+xml',
  css: 'text/css; charset=utf-8',
  wasm: 'application/wasm',
  png: 'image/png',
  txt: 'text/plain; charset=utf-8',
  ico: 'image/x-icon',
  html: 'text/html; charset=utf-8',
  webmanifest: 'application/manifest+json',
}

function compressed(name) {
  const [offset, size] = files.get(name)
  return archive.subarray(body + offset, body + offset + size)
}

// Only defer the official entry module until Wasmer has started. All JS and CSS
// from the OpenCode release are served byte-for-byte, with their original URLs.
const launch = readFileSync(new URL('./launch.html', import.meta.url), 'utf8')
const html = Buffer.from(
  brotliDecompressSync(compressed('index.html'))
    .toString()
    .replace(
      /<script type="module" crossorigin src="([^"]+)"><\/script>/,
      '<script type="module" id="start" data-entry="$1" src="/_wasmer/client.mjs"></script>',
    )
    .replace('</body>', launch + '</body>'),
)
const inline = html
  .toString()
  .match(/<script\b(?![^>]*\bsrc\s*=)[^>]*\bid=(["'])oc-theme-preload-script\1[^>]*>([\s\S]*?)<\/script>/i)
const hash = inline ? " 'sha256-" + createHash('sha256').update(inline[2]).digest('base64') + "'" : ''
const csp =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'" +
  hash +
  "; style-src 'self' 'unsafe-inline'; img-src 'self' data: https: blob:; font-src 'self' data:; media-src 'self' data: blob:; connect-src * data: blob:; worker-src 'self' blob:; frame-src 'self' blob:; object-src 'self' blob:"

export function isApi(path) {
  return path === '/api' || path.startsWith('/api/') || path.startsWith('/auth/') || path === '/openapi.json'
}

// Returns false for API routes. All other requests receive a response.
export function serveWeb(req, res) {
  const path = new URL(req.url, 'http://localhost').pathname
  if (isApi(path)) return false
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' }).end()
    return true
  }
  const key = path.slice(1)
  if ((key.startsWith('_assets/') || key.startsWith('icons/')) && !files.has(key)) {
    res.writeHead(404, { 'Cache-Control': 'no-store' }).end()
    return true
  }
  const file = files.has(key) ? key : 'index.html'
  const index = file === 'index.html'
  const brotli =
    !index &&
    (req.headers['accept-encoding'] ?? '').split(',').some((entry) => {
      const [encoding, ...params] = entry.trim().toLowerCase().split(';')
      return encoding.trim() === 'br' && !params.some((param) => /^q=0(?:\.0*)?$/.test(param.trim()))
    })
  const data = index ? html : brotli ? compressed(file) : brotliDecompressSync(compressed(file))
  res.writeHead(200, {
    'Content-Type': types[file.split('.').at(-1)] ?? 'application/octet-stream',
    'Content-Length': data.length,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': index || file === 'sw.js' ? 'no-cache' : 'public, max-age=31536000, immutable',
    ...(index ? { 'Content-Security-Policy': csp } : { Vary: 'Accept-Encoding' }),
    ...(brotli ? { 'Content-Encoding': 'br' } : {}),
  })
  res.end(req.method === 'HEAD' ? undefined : data)
  return true
}
