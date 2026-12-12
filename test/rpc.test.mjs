import test from 'node:test'
import assert from 'node:assert/strict'
import { createTransport } from '../rpc.mjs'
import { allowed, providerFetch } from '../providers.mjs'

function connect(handle) {
  const local = createTransport(
    async (m) => remote.receive(m),
    async (r) => new Response(r.body),
  )
  const remote = createTransport(async (m) => local.receive(m), handle)
  return [local, remote]
}

test('simultaneous calls, binary chunks and UTF-8 round trip', async () => {
  const [a, b] = connect(
    async (request) =>
      new Response(await request.arrayBuffer(), { status: 201, headers: { 'x-test': 'yes' } }),
  )
  const input = 'Привет, Wasmer'.repeat(8000)
  const [first, second] = await Promise.all([
    a.request('http://localhost/api/session', { method: 'POST', body: input }),
    b.request('https://api.openai.com/v1/test', { method: 'POST', body: 'abc' }),
  ])
  assert.equal(first.status, 201)
  assert.equal(first.headers.get('x-test'), 'yes')
  assert.equal(await first.text(), input)
  assert.equal(await second.text(), 'abc')
})

test('stream cancellation reaches the other end', async () => {
  let signal
  const [local] = connect((req) => {
    signal = req.signal
    return new Response(
      new ReadableStream({
        start(c) {
          c.enqueue(new Uint8Array([0x41]))
          signal.addEventListener('abort', () => c.close())
        },
      }),
    )
  })
  const stream = (await local.request('http://localhost/api/event')).body.getReader()
  assert.equal((await stream.read()).value[0], 0x41)
  await stream.cancel()
  assert.equal(signal.aborted, true)
})

test('empty bodies and errors', async () => {
  const [local] = connect((req) => {
    if (req.url.endsWith('/bad')) throw new TypeError('fail')
    return new Response(null, { status: 204 })
  })
  const resp = await local.request('http://localhost/empty')
  assert.equal(resp.status, 204)
  assert.equal(resp.body, null)
  await assert.rejects(local.request('http://localhost/bad'), /TypeError/)
})

test('network is restricted to public provider origins', async () => {
  assert.equal(allowed('https://opencode.ai/inference/openai/v1'), true)
  for (const url of [
    'http://opencode.ai/',
    'https://localhost/',
    'https://api.openai.com:1234/',
    'https://opencode.ai.other.invalid/',
  ]) {
    assert.equal((await providerFetch(new Request(url))).status, 403)
  }
})

test('provider relay forwards compressed bytes and drops unrelated credentials', async (t) => {
  const data = (await import('node:zlib')).gzipSync('Пример')
  const url = 'https://opencode.ai/inference/openai/v1/chat/completions'
  t.mock.method(globalThis, 'fetch', async (target, init) => {
    assert.equal(target, url)
    assert.equal(init.redirect, 'error')
    assert.equal(init.headers.get('content-encoding'), 'gzip')
    assert.equal(init.headers.get('authorization'), 'Bearer test')
    assert.equal(init.headers.get('cookie'), null)
    assert.equal(init.headers.get('x-forwarded-host'), null)
    assert.deepEqual(Buffer.from(await new Response(init.body).arrayBuffer()), data)
    return new Response('data: hello\n\n', {
      headers: { 'content-type': 'text/event-stream', 'set-cookie': 'drop=true' },
    })
  })
  const response = await providerFetch(
    new Request(url, {
      method: 'POST',
      headers: {
        'content-encoding': 'gzip',
        authorization: 'Bearer test',
        cookie: 'no=true',
        'x-forwarded-host': 'test.invalid',
      },
      body: data,
    }),
  )
  assert.equal(response.headers.get('set-cookie'), null)
  assert.equal(response.headers.get('content-type'), 'text/event-stream')
  assert.equal(await response.text(), 'data: hello\n\n')
})
