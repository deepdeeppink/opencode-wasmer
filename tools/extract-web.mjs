/**
 * Extract the unmodified OpenCode web application from the official npm release.
 * See https://github.com/anomalyco/opencode/blob/v2.5.1/packages/cli/src/app-archive.ts
 * and https://github.com/anomalyco/opencode/blob/v2.5.1/packages/cli/script/app-assets.ts.
 * No host binary is executed. Run with Node 24+ and an installed npm CLI.
 */
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { brotliDecompressSync } from 'node:zlib'
import assert from 'node:assert/strict'

const version = '2.5.1'
const cliIntegrity =
  'U0NG5ofVscMnoZoDas9NUfZ+6dDc26Tm1yhBBpcR2LioteLzy4dyKjxYVFTFjS0UinqiKLn0iJfbDzG4XUONjg=='
const download = async () => {
  const temp = await mkdtemp(path.join(tmpdir(), 'opencode-web-'))
  try {
    const npm = process.env.npm_execpath ? [process.execPath, process.env.npm_execpath] : ['npm']
    const name = execFileSync(
      npm[0],
      [
        ...npm.slice(1),
        'pack',
        '--silent',
        '--ignore-scripts',
        '--pack-destination',
        temp,
        '@opencode/cli-linux-x64@' + version,
      ],
      { encoding: 'utf8' },
    ).trim()
    const archive = path.join(temp, path.basename(name))
    assert.equal(
      createHash('sha512')
        .update(await readFile(archive))
        .digest('base64'),
      cliIntegrity,
    )
    execFileSync('tar', ['-xzf', archive, '-C', temp, 'package/bin/opencode'])
    return await readFile(path.join(temp, 'package/bin/opencode'))
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}
const cli = process.argv[2] ? await readFile(process.argv[2]) : await download()
const at = cli.indexOf('{"_assets/')
assert.ok(at >= 4, 'OpenCode UI index not found')
const body = at + cli.readUInt32LE(at - 4)
const index = JSON.parse(cli.toString('utf8', at, body))
assert.ok(index['index.html'] && index['sw.js'])
let length = 0
for (const [file, [start, size]] of Object.entries(index)) {
  assert.ok(
    file &&
      !file.startsWith('/') &&
      !file.includes('..') &&
      start === length &&
      Number.isSafeInteger(size) &&
      size > 0 &&
      body + start + size <= cli.length,
    file,
  )
  length += size
}
const [start, size] = index['index.html']
const html = brotliDecompressSync(cli.subarray(body + start, body + start + size)).toString()
assert.match(html, /opencode/i)
const result = cli.subarray(at - 4, body + length)
const sha = createHash('sha256').update(result).digest('hex')
await writeFile(new URL('../dist/web.bin', import.meta.url), result)
console.log('OpenCode', version, Object.keys(index).length, 'assets', result.length, 'bytes. SHA256', sha)
