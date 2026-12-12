import { startSandbox, project } from './sandbox.mjs'
import { packages } from './packages.mjs'
import { allowed } from './providers.mjs'

const http = window.fetch.bind(window)
const screen = document.querySelector('#launch')
const progress = (text, n) => {
  screen.querySelector('#phase').textContent = text
  screen.querySelector('#meter').style.width = n + '%'
}
function failed(error) {
  console.error(error)
  if (!screen.isConnected) document.body.append(screen)
  screen.querySelector('h1').textContent = 'OpenCode недоступен'
  screen.querySelector('#track').hidden = true
  screen.querySelector('#phase').textContent = error.message
  const retry = screen.querySelector('button')
  retry.hidden = false
  retry.onclick = () => location.reload()
}

async function asset(path) {
  const response = await http('/_wasmer/' + path)
  if (!response.ok) throw new Error('Не удалось загрузить ' + path + ' (HTTP ' + response.status + ')')
  return response
}

async function providerFetch(request) {
  if (!allowed(request.url)) return new Response('Provider unavailable', { status: 403 })
  // Keep the destination and API keys out of access logs and query strings.
  return http('/_wasmer/provider', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-wasmer-fetch': '1' },
    body: JSON.stringify({
      url: request.url,
      method: request.method,
      headers: [...request.headers],
      data: request.body ? new Uint8Array(await request.arrayBuffer()).toBase64() : null,
    }),
    signal: request.signal,
    redirect: 'error',
  })
}

async function browser() {
  const { Wasmer } = await import('/_wasmer/sdk/dist/index.js')
  const wasmer = new Wasmer({ parallelism: 2 })
  // Preload the exact Bash and Coreutils distributions used by Edge.js.
  // These keys are specific to the cache layout of Wasmer SDK 0.19.1.
  const cache = await caches.open('wasmer-sdk-cache-v1-default')
  let loaded = 0
  async function bytes(path) {
    const data = new Uint8Array(await (await asset(path)).arrayBuffer())
    loaded += data.byteLength
    progress('Загружаем файлы среды', Math.min(48, 7 + loaded / 3000000))
    return data
  }
  async function seed(name) {
    const hash = packages[name]
    const record = await (await asset('registry/' + name + '.json')).json()
    if (record.response.data.getPackage.versions[0].v3.piritaSha256Hash !== hash)
      throw new Error('Версия пакета ' + name + ' не совпадает с манифестом')
    record.unix_timestamp = Math.floor(Date.now() / 1000)
    const key = (path) => 'https://wasmer-sdk.invalid/' + encodeURIComponent('cache-v1/' + path)
    await cache.put(key('registry/wasmer#' + name), Response.json(record))
    const path = key('packages/' + hash + '.bin')
    if (!(await cache.match(path))) await cache.put(path, new Response(await bytes(name + '.webc')))
  }

  progress('Запускаем Wasmer в браузере', 6)
  const [edge, code] = await Promise.all([
    bytes('edge.webc'),
    bytes('opencode.cjs'),
    seed('bash'),
    seed('coreutils'),
    wasmer.ready(),
  ])
  const instance = await startSandbox(wasmer, { edge, code, providerFetch, progress, failed })
  console.info('OpenCode in Wasmer', JSON.stringify(instance.status))
  // Route the unmodified OpenCode client's same-origin API calls to WASIX.
  window.fetch = function (input, init) {
    const url = new URL(input instanceof Request ? input.url : input, location.href)
    if (url.origin === location.origin && /^\/(api(?:\/|$)|auth\/|openapi\.json$)/.test(url.pathname)) {
      return instance.request(input, init)
    }
    return http(input, init)
  }
  window.addEventListener('pagehide', (event) => {
    if (!event.persisted) void instance.close().finally(() => wasmer.close())
  })
}

async function run() {
  if (
    !window.crossOriginIsolated ||
    !globalThis.caches ||
    !WebAssembly.Suspending ||
    !Uint8Array.fromBase64
  ) {
    throw new Error(
      'Откройте страницу в отдельной вкладке актуальной версии Chrome или Edge через HTTPS или localhost. Нужны изоляция страницы и поддержка WebAssembly JSPI.',
    )
  }
  await browser()
  progress('Открываем рабочую папку', 89)
  // First access initializes provider plugins asynchronously. Wait for discovery
  // so that the initial draft can offer a model even before the event stream starts.
  const params = new URLSearchParams({ 'location[directory]': project })
  for (let attempt = 0; attempt < 24; attempt++) {
    const response = await fetch('/api/model?' + params)
    if (!response.ok) throw new Error('Не удалось открыть проект (HTTP ' + response.status + ')')
    if ((await response.json()).data?.length) break
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  // The standard New Session route obtains the draft's directory from
  // OpenCode Web's tab store. Do not create a conversation until first send.
  const key = 'opencode.window.browser.dat:tabs'
  const tabs = JSON.parse(localStorage.getItem(key) || '[]')
  let draft = tabs.find((t) => t.type === 'draft' && t.server === location.origin && t.directory === project)
  if (!draft) {
    draft = { type: 'draft', draftID: crypto.randomUUID(), server: location.origin, directory: project }
    localStorage.setItem(key, JSON.stringify([...tabs, draft]))
  }
  history.replaceState(history.state, '', '/new-session?draftId=' + encodeURIComponent(draft.draftID))
  progress('Открываем OpenCode Web', 98)
  await import(document.querySelector('#start').dataset.entry)
  // Keep the splash visible while Solid mounts the first view.
  if (!document.querySelector('#root main')) {
    await new Promise((resolve) => {
      const observer = new MutationObserver(() => {
        if (document.querySelector('#root main')) finish()
      })
      const finish = () => {
        observer.disconnect()
        clearTimeout(timeout)
        resolve()
      }
      const timeout = setTimeout(finish, 5000)
      observer.observe(document.querySelector('#root'), { childList: true, subtree: true })
    })
  }
  screen.remove()
}
run().catch(failed)
