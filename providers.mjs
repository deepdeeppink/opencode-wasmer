// Do not give the sandbox host network access. Allow only specific public APIs.
// No browser cookies, host credentials, forwarded headers or HTTP redirects.
export const providers = {
  opencode: ['opencode.ai', 'api.opencode.ai'],
  'opencode-go': ['opencode.ai'],
  openai: ['api.openai.com'],
  anthropic: ['api.anthropic.com'],
  google: ['generativelanguage.googleapis.com'],
  deepseek: ['api.deepseek.com'],
  mistral: ['api.mistral.ai'],
  xai: ['api.x.ai'],
  groq: ['api.groq.com'],
  openrouter: ['openrouter.ai'],
}
const allow = new Set(Object.values(providers).flat())
const headersAllowed =
  /^(accept|authorization|content-encoding|content-type|anthropic-[a-z-]+|x-(api-key|goog-api-key|goog-api-client|opencode-[a-z-]+|title)|openai-(organization|project|beta)|http-referer|user-agent)$/
export function allowed(url) {
  const u = new URL(url)
  return u.protocol === 'https:' && !u.port && !u.username && !u.password && allow.has(u.hostname)
}
export async function providerFetch(request) {
  if (!allowed(request.url) || !['GET', 'POST'].includes(request.method))
    return new Response('Provider unavailable', { status: 403 })
  const headers = new Headers([...request.headers].filter(([key]) => headersAllowed.test(key)))
  const result = await fetch(request.url, {
    method: request.method,
    headers,
    body: request.body,
    duplex: 'half',
    redirect: 'error',
    signal: AbortSignal.any([request.signal, AbortSignal.timeout(300000)]),
  })
  const safe = new Headers()
  for (const name of ['content-type', 'retry-after', 'request-id', 'x-request-id']) {
    if (result.headers.has(name)) safe.set(name, result.headers.get(name))
  }
  return new Response(result.body, { status: result.status, headers: safe })
}
