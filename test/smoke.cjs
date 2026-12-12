#!/usr/bin/env node
// Intercept the external provider before sending any prompts.
// npm run test:browser  (or pass the URL of the running local app)
const assert = require('node:assert/strict')
const { existsSync } = require('node:fs')
const { chromium } = require('playwright')

async function test(url, expected) {
  const browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
    headless: true,
    args: ['--disable-dev-shm-usage'],
  })
  const start = Date.now()
  try {
    const page = await browser.newPage({
      locale: 'ru-RU',
      serviceWorkers: 'block',
      viewport: { width: 1366, height: 850 },
    })
    page.setDefaultTimeout(60_000)
    page.setDefaultNavigationTimeout(120_000)
    page.on('pageerror', (err) => console.error('Browser error:', err.message))
    // All model requests stay inside Playwright. The server and UI are real.
    let sent = false
    await page.route('**/_wasmer/provider', async (route) => {
      const packet = route.request().postDataJSON()
      if (!packet.url.startsWith('https://opencode.ai/inference/openai/v1/chat/completions'))
        return route.fulfill({ status: 404, body: '' })
      const raw = Buffer.from(packet.data, 'base64')
      const headers = new Headers(packet.headers)
      const body = (
        headers.get('content-encoding') === 'gzip' ? require('node:zlib').gunzipSync(raw) : raw
      ).toString('utf8')
      if (body.includes('Привет! Проверяем запуск OpenCode')) sent = true
      const parsed = JSON.parse(body)
      console.log('Intercepted model', parsed.model)
      const base = { id: 'chatcmpl-test', created: Math.floor(Date.now() / 1000), model: parsed.model }
      const msg = { role: 'assistant', content: expected }
      const usage = { prompt_tokens: 2, completion_tokens: 2, total_tokens: 4 }
      if (!parsed.stream)
        return route.fulfill({
          json: {
            ...base,
            object: 'chat.completion',
            choices: [{ index: 0, message: msg, finish_reason: 'stop' }],
            usage,
          },
        })
      const blocks = [
        { choices: [{ index: 0, delta: msg, finish_reason: null }] },
        { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage },
      ]
      const sse =
        blocks
          .map((o) => 'data: ' + JSON.stringify({ ...base, object: 'chat.completion.chunk', ...o }) + '\n\n')
          .join('') + 'data: [DONE]\n\n'
      return route.fulfill({ body: sse, contentType: 'text/event-stream' })
    })
    await page.goto(url, { waitUntil: 'domcontentloaded' })
    await page.waitForURL(/\/new-session\?draftId=/, { waitUntil: 'domcontentloaded' })
    const main = page.getByRole('main')
    const editor = main.getByRole('textbox', { name: 'Промпт', exact: true })
    await editor.waitFor()
    console.log('OpenCode Web ready in', Math.round((Date.now() - start) / 1000), 's')

    const search = page.getByRole('dialog').getByRole('combobox', { name: 'Поиск сессий' })
    await page.getByRole('button', { name: 'Поиск сессий', exact: true }).click()
    await search.waitFor()
    await page.keyboard.press('Escape')
    await search.waitFor({ state: 'hidden' })
    console.log('Session search opened and closed')

    // Wait for agent discovery as well as the prompt editor before sending.
    await main.getByRole('button', { name: 'Выбрать агента' }).waitFor()
    const info = await page.evaluate(async () => (await fetch('/api/info')).json())
    assert.equal(info.version, '2.5.1')
    assert.equal(info.hostname, 'wasmer.sh')
    const result = await page.evaluate(async () => {
      const file = 'тест.txt'
      const write = await fetch('/api/experimental/fs/write?path=' + encodeURIComponent(file), {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream' },
        body: new TextEncoder().encode('Локальный файл'),
      })
      const read = await fetch('/api/fs/read/' + encodeURIComponent(file))
      return { write: write.status, read: read.status, text: await read.text() }
    })
    assert.deepEqual(result, { write: 200, read: 200, text: 'Локальный файл' })
    console.log('File round trip confirmed in the Wasmer project')
    await main.getByText('Big Pickle', { exact: true }).first().waitFor({ timeout: 30000 })
    const prompt = 'Привет! Проверяем запуск OpenCode. Номер проверки ' + start
    await editor.click()
    await page.keyboard.insertText(prompt)
    await main.getByRole('button', { name: 'Отправить', exact: true }).click()
    // The title generator can echo the mock response. Check only an assistant
    // message after this unique prompt, even if a previous test used this session.
    await page.waitForFunction(
      ({ prompt, expected }) => {
        const rows = Array.from(document.querySelectorAll('main [data-timeline-row]'))
        const user = rows.findIndex((row) => row.innerText.includes(prompt))
        if (user < 0) return false
        return rows.slice(user + 1).some((row) => {
          const answer = row.querySelector(
            '[data-slot="session-turn-assistant-content"] [data-component="markdown"]',
          )
          return answer && answer.innerText.trim() === expected
        })
      },
      { prompt, expected: expected.trim() },
    )
    assert.ok(sent)
    console.log('PASS: expected assistant reply rendered')
  } finally {
    await browser.close()
  }
}

async function main() {
  const url = process.argv[2]
  const reply = 'Проверка пройдена'
  if (url) return test(url, reply)
  const { createServer } = await import('../server.mjs')
  const server = createServer()
  try {
    server.listen(0, '127.0.0.1')
    await require('node:events').once(server, 'listening')
    await test('http://127.0.0.1:' + server.address().port + '/', reply)
  } finally {
    server.close()
  }
}
main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
