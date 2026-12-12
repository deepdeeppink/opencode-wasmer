import { createTransport } from './rpc.mjs'

export const project = '/workspace/project'

export async function startSandbox(wasmer, { edge, code, providerFetch, progress, failed }) {
  progress('Подключаем Edge.js', 54)
  const pkg = await wasmer.packages.load(edge)
  const sandbox = await wasmer.sandboxes.create({
    packages: [pkg],
    network: { mode: 'disabled' },
    env: {
      HOME: '/workspace/home',
      PATH: '/bin:/usr/bin',
      SHELL: '/bin/bash',
      OPENCODE_PHOTON_WASM_PATH: '/workspace/app/photon.wasm',
    },
    files: {
      'app/opencode.cjs': code,
      'home/.config/opencode/opencode.json': '{}',
      'project/README.md': '# Wasmer\n\nРабочая папка OpenCode внутри Wasmer.\n',
    },
  })
  progress('Запускаем сервер OpenCode', 70)
  const proc = await sandbox
    .command('node', ['/workspace/app/opencode.cjs'], { cwd: project })
    .spawn({ stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' })
  let queue = Promise.resolve()
  const transport = createTransport((message) => {
    const line = JSON.stringify(message) + '\n'
    queue = queue.then(() => proc.stdin.write(line))
    return queue
  }, providerFetch)
  let stopping = false
  const startup = Promise.withResolvers()
  const abort = (error) => {
    transport.stop(error)
    startup.reject(error)
    if (!stopping) failed?.(error)
  }
  async function pump() {
    for await (const line of proc.stdout.lines()) {
      if (!line.startsWith('OC>')) continue
      const msg = JSON.parse(line.slice(3))
      if (msg.type === 'ready') startup.resolve(msg)
      else transport.receive(msg)
    }
  }
  async function drain() {
    for await (const line of proc.stderr.lines()) {
      if (/^(Failed to execute|Error: |TypeError: |OpenCode failed)/.test(line))
        console.error(line.slice(0, 200))
    }
  }
  pump().catch(abort)
  drain().catch(abort)
  proc.wait().then((r) => abort(new Error('Процесс OpenCode завершился с кодом ' + r.exitCode)), abort)
  const status = await startup.promise
  if (status.platform !== 'wasi' || status.info.version !== '2.5.1')
    throw new Error('Неожиданная версия среды')
  return {
    status,
    sandbox,
    request: transport.request,
    async close() {
      stopping = true
      transport.stop(new Error('Closed'))
      await proc.stdin.close().catch(() => {})
      await proc.terminate({ gracePeriodMs: 500 }).catch(() => {})
      await sandbox.close()
    },
  }
}
