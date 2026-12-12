import http from 'node:http'
import { Readable } from 'node:stream'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { serveWeb } from './web.mjs'
import { providerFetch } from './providers.mjs'

async function asset(path, req, res) {
  const pathMap = {
    'client.mjs': 'client.mjs',
    'rpc.mjs': 'rpc.mjs',
    'sandbox.mjs': 'sandbox.mjs',
    'providers.mjs': 'providers.mjs',
    'packages.mjs': 'packages.mjs',
    'registry/bash.json': 'registry/bash.json',
    'registry/coreutils.json': 'registry/coreutils.json',
    'opencode.cjs': 'dist/opencode.cjs',
    'edge.webc': 'dist/edge.webc',
    'bash.webc': 'dist/bash.webc',
    'coreutils.webc': 'dist/coreutils.webc',
  }
  let file = Object.hasOwn(pathMap, path) && pathMap[path]
  if (/^sdk\/(dist|pkg)\/[a-zA-Z0-9._/-]+\.(m?js|wasm)$/.test(path) && !path.includes('..'))
    file = 'node_modules/@wasmer/' + path
  if (!file) return res.writeHead(404).end()
  const gzip = file.startsWith('dist/') && /\bgzip\b/.test(req.headers['accept-encoding'] ?? '')
  const source = new URL(file + (gzip ? '.gz' : ''), import.meta.url)
  const meta = await stat(source)
  if (!meta.isFile()) return res.writeHead(404).end()
  const type = {
    js: 'text/javascript',
    mjs: 'text/javascript',
    wasm: 'application/wasm',
    json: 'application/json',
  }[file.split('.').at(-1)]
  const tag = 'W/"' + meta.size + '-' + Math.floor(meta.mtimeMs) + '"'
  res.setHeader('ETag', tag)
  res.setHeader('Vary', 'Accept-Encoding')
  res.setHeader('Cache-Control', 'private, no-cache')
  if (req.headers['if-none-match'] === tag) return res.writeHead(304).end()
  res.writeHead(200, {
    'Content-Type': type || 'application/octet-stream',
    'Content-Length': meta.size,
    ...(gzip ? { 'Content-Encoding': 'gzip' } : {}),
  })
  if (req.method === 'HEAD') return res.end()
  createReadStream(source)
    .on('error', () => res.destroy())
    .pipe(res)
}

async function forward(req, res) {
  if (
    req.method !== 'POST' ||
    req.headers['x-wasmer-fetch'] !== '1' ||
    (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin')
  )
    return res.writeHead(403).end()
  let size = 0
  const chunks = []
  for await (const chunk of req) {
    size += chunk.length
    if (size > 32 * 1024 * 1024) return res.writeHead(413).end()
    chunks.push(chunk)
  }
  const { url, method, headers, data } = JSON.parse(Buffer.concat(chunks).toString())
  const ac = new AbortController()
  res.once('close', () => ac.abort())
  const response = await providerFetch(
    new Request(url, { method, headers, body: data ? Buffer.from(data, 'base64') : null, signal: ac.signal }),
  )
  res.writeHead(response.status, {
    'Cache-Control': 'no-store',
    'X-Accel-Buffering': 'no',
    'Content-Security-Policy': "default-src 'none'",
    ...Object.fromEntries(response.headers),
  })
  res.flushHeaders()
  if (!response.body) return res.end()
  Readable.fromWeb(response.body)
    .on('error', () => res.destroy())
    .pipe(res)
}

export function createServer() {
  return http.createServer(async (req, res) => {
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
    res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    try {
      const path = new URL(req.url, 'http://localhost').pathname
      if (path === '/_wasmer/provider') return await forward(req, res)
      if (path.startsWith('/_wasmer/')) return await asset(path.slice('/_wasmer/'.length), req, res)
      if (!serveWeb(req, res)) res.writeHead(404).end('The OpenCode API runs in your browser tab.')
    } catch (e) {
      if (res.headersSent) res.destroy()
      else res.writeHead(e.code === 'ENOENT' ? 404 : 502).end('Request failed')
    }
  })
}
if (import.meta.main) {
  const port = Number(process.env.PORT ?? 3000)
  const host = process.env.HOST ?? '127.0.0.1'
  const server = createServer()
  server.listen(port, host, () => console.log('OpenCode Web on http://' + host + ':' + server.address().port))
}
