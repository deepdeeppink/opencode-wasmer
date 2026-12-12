// A duplex Request/Response transport. Neither the server nor its subprocesses
// in WASIX need access to the host TCP stack. Each direction has its own IDs.
const encode = (data) =>
  typeof Buffer === 'function' ? Buffer.from(data).toString('base64') : new Uint8Array(data).toBase64()
const decode = (data) =>
  typeof Buffer === 'function' ? Buffer.from(data, 'base64') : Uint8Array.fromBase64(data)

export function createTransport(send, handle) {
  let seq = 0,
    closed = false
  const outbound = new Map(),
    inbound = new Map()

  function finish(id, error) {
    const item = outbound.get(id)
    if (!item) return
    outbound.delete(id)
    item.cleanup()
    if (error) {
      item.reject(error)
      item.stream?.error(error)
    } else item.stream?.close()
  }

  async function request(input, options) {
    const req = new Request(input, options)
    const body = req.body ? encode(await req.arrayBuffer()) : null
    if (closed) throw new Error('Wasmer stopped')
    req.signal.throwIfAborted()
    const id = ++seq
    return new Promise((resolve, reject) => {
      const abort = () => {
        if (!outbound.has(id)) return
        finish(id, new DOMException('Aborted', 'AbortError'))
        send({ type: 'abort', id }).catch(() => {})
      }
      req.signal.addEventListener('abort', abort, { once: true })
      outbound.set(id, {
        resolve,
        reject,
        abort,
        cleanup: () => req.signal.removeEventListener('abort', abort),
      })
      send({ type: 'request', id, method: req.method, url: req.url, headers: [...req.headers], body }).catch(
        (e) => finish(id, e),
      )
    })
  }

  async function respond(message) {
    const { id, url, method, headers, body } = message
    const ac = new AbortController()
    inbound.set(id, ac)
    try {
      const response = await handle(
        new Request(url, {
          method,
          headers,
          body: body === null ? null : decode(body),
          signal: ac.signal,
        }),
      )
      await send({
        type: 'headers',
        id,
        status: response.status,
        headers: [...response.headers],
        body: method !== 'HEAD' && !!response.body,
      })
      if (response.body && method !== 'HEAD') {
        for await (const chunk of response.body) {
          if (ac.signal.aborted) break
          for (let i = 0; i < chunk.length; i += 32768) {
            await send({ type: 'chunk', id, data: encode(chunk.subarray(i, i + 32768)) })
          }
        }
      }
      await send({ type: 'end', id })
    } catch (e) {
      if (!ac.signal.aborted)
        await send({ type: 'failure', id, error: e.name || 'Request failed' }).catch(() => {})
    } finally {
      inbound.delete(id)
    }
  }

  function receive(message) {
    const { id, type } = message
    if (type === 'request') return void respond(message)
    if (type === 'abort') return inbound.get(id)?.abort()
    const item = outbound.get(id)
    if (!item) return
    try {
      if (type === 'headers') {
        const stream = message.body
          ? new ReadableStream({
              start(controller) {
                item.stream = controller
              },
              cancel() {
                item.stream = null
                item.abort()
              },
            })
          : null
        item.resolve(new Response(stream, { status: message.status, headers: message.headers }))
      } else if (type === 'chunk') item.stream.enqueue(decode(message.data))
      else if (type === 'end') finish(id)
      else if (type === 'failure') finish(id, new Error(message.error))
    } catch (err) {
      finish(id, err)
    }
  }
  function stop(reason) {
    closed = true
    for (const id of outbound.keys()) finish(id, reason)
    for (const ac of inbound.values()) ac.abort()
  }
  return { request, receive, stop }
}
