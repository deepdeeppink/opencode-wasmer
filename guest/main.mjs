// Executed by the "node" command in wasmer/edgejs, never by the host.
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import { ready } from 'node:sqlite'
import { ServerFetch } from '@opencode/server/fetch'
import { Effect, Scope, References } from 'effect'
import { createTransport } from '../rpc.mjs'

const send = async (message) => {
  if (!process.stdout.write('OC>' + JSON.stringify(message) + '\n')) await once(process.stdout, 'drain')
}

async function start() {
  await ready
  const scope = Effect.runSync(Scope.make())
  const transport = createTransport(send, (request) => handle(request))
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity })
  lines.on('line', (line) => transport.receive(JSON.parse(line)))
  lines.on('close', () => process.exit(0))
  const handle = await Effect.runPromise(
    Scope.provide(
      ServerFetch.make({
        app: { name: 'opencode', version: '2.5.1', channel: 'latest' },
        database: { path: ':memory:' },
        config: { directory: '/workspace/home/.config/opencode', project: true, claude: false },
        models: { fetch: false },
        fs: { filewatcher: false, fff: false },
        fetch: transport.request,
      }),
      scope,
    ).pipe(Effect.provideService(References.MinimumLogLevel, 'None')),
  )
  const info = await handle(new Request('http://localhost/api/info'))
  if (!info.ok) throw new Error('OpenCode /api/info returned HTTP ' + info.status)
  await send({
    type: 'ready',
    info: await info.json(),
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    cwd: process.cwd(),
  })
}

start().catch((e) => {
  console.error('OpenCode failed to start', e)
  process.exit(1)
})
