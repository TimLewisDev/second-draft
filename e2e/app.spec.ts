import { expect, type Page, test } from '@playwright/test'

/** Stands in for Claude, so tests cost nothing and never need a key. */
async function fakeClaude(page: Page, answers: ((task: string) => unknown)[]) {
  const sent: any[] = []
  await page.route('https://api.anthropic.com/**', async (route) => {
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors })
    if (route.request().url().includes('/models/')) return route.fulfill({ headers: cors, json: { type: 'model', id: 'claude-opus-5-6' } })
    const body = route.request().postDataJSON()
    sent.push(body)
    const answer = answers.shift()!(JSON.stringify(body.messages))
    const text = typeof answer === 'string' ? answer : JSON.stringify(answer)
    const events = [
      { type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1000, output_tokens: 1 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 200 } },
      { type: 'message_stop' },
    ]
    await route.fulfill({ headers: { ...cors, 'content-type': 'text/event-stream' }, body: events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('') })
  })
  return sent
}

const show = async (page: Page, name: 'Editor' | 'Chapters') => {
  const button = page.getByRole('banner').getByRole('button', { name })
  if ((await button.getAttribute('aria-pressed')) !== 'true') await button.click()
}
const openSample = async (page: Page) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Try a sample' }).click()
  await expect(page.getByText('We found 3 chapters')).toBeVisible()
  await page.getByRole('button', { name: 'Save my book' }).click()
  await expect(page.getByRole('heading', { name: 'Chapter 1: The Shed' })).toBeVisible()
}
const connect = async (page: Page) => {
  await page.getByRole('button', { name: 'Set up a Claude key' }).click()
  await page.getByLabel('Your key').fill('sk-ant-test-1234')
  await page.getByRole('button', { name: 'Connect Claude' }).click()
}
const manuscript = (page: Page) => page.locator('.manuscript')
const edit = (paragraph: number, original: string, replacement: string) => ({ paragraph, original, replacement, kind: 'grammar', why: 'A slip.' })

test.beforeEach(({ page }) => {
  page.on('pageerror', (e) => console.log(e.stack))
})

test('writing is saved and survives a reload', async ({ page }) => {
  await openSample(page)
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  await manuscript(page).locator('p').first().click()
  await page.keyboard.press('End')
  await page.keyboard.type(' Added words.')
  await expect(manuscript(page)).toContainText('Added words.')
  await page.waitForTimeout(900)
  await page.reload()
  await page.getByRole('button', { name: /The Clock Shed/ }).click()
  await expect(manuscript(page)).toContainText('Added words.')
})

test('grammar suggestions can be accepted, kept, undone and accepted together', async ({ page }) => {
  const sent = await fakeClaude(page, [
    () => ({
      edits: [
        edit(1, 'everything he could not bare to throw away', 'everything he could not bear to throw away'),
        edit(2, 'which was more then he could say', 'which was more than he could say'),
        edit(3, 'They was a way of keeping hold', 'They were a way of keeping hold'),
        edit(3, 'words that are not in the book', 'nothing'),
      ],
    }),
  ])
  await openSample(page)
  await show(page, 'Editor')
  await page.getByRole('button', { name: /Fix spelling and grammar/ }).click()
  await connect(page)
  await page.getByRole('button', { name: 'Check it' }).click()
  await expect(page.getByText('Claude suggested 3 changes.')).toBeVisible()
  await expect(page.locator('.hl')).toHaveCount(3)

  await page.getByRole('button', { name: 'Accept', exact: true }).first().click()
  await expect(manuscript(page)).toContainText('could not bear to throw')
  await page.getByRole('button', { name: 'Undo' }).last().click()
  await expect(manuscript(page)).toContainText('could not bare to throw')
  await expect(page.locator('.card')).toHaveCount(3)

  await page.getByRole('button', { name: 'Keep mine' }).nth(1).click()
  await page.getByRole('button', { name: 'Accept all 2 corrections' }).click()
  await expect(manuscript(page)).toContainText('could not bear to throw')
  await expect(manuscript(page)).toContainText('more then he could say')
  await expect(manuscript(page)).toContainText('They were a way of keeping hold')

  expect(sent).toHaveLength(1)
  expect(JSON.stringify(sent)).not.toContain('sk-ant')
  expect(sent[0].messages[0].content[0].text).toContain('[1] My grandfather kept a shed')
})

test('repeated ideas link to their place, and a change can be suggested there', async ({ page }) => {
  await fakeClaude(page, [
    () => ({
      overall: 'One idea comes back.',
      findings: [
        {
          theme: 'Objects hold memories',
          explanation: 'Both say the same.',
          advice: 'Keep the letters.',
          importance: 'high',
          passages: [
            { chapter: 1, paragraph: 3, quote: 'we hold on to things because we are afraid of forgetting', note: 'First statement' },
            { chapter: 2, paragraph: 3, quote: 'people keep objects because they fear losing their memories', note: 'Said again' },
          ],
        },
      ],
    }),
    (task) => {
      expect(task).toContain('Keep the letters.')
      return { edits: [edit(3, 'It struck me then that people keep objects because they fear losing their memories. An old', 'An old')] }
    },
  ])
  await openSample(page)
  await show(page, 'Editor')
  await page.getByRole('button', { name: /Find repeated ideas/ }).click()
  await connect(page)
  await page.getByRole('button', { name: 'Whole book' }).click()
  await page.getByRole('button', { name: 'Look for repeats' }).click()
  await expect(page.getByRole('heading', { name: 'Objects hold memories' })).toBeVisible()
  await page.getByRole('button', { name: /people keep objects/ }).click()
  await expect(page.getByRole('heading', { name: 'Chapter 2: The Letters' })).toBeVisible()
  await expect(page.locator('.hl.active')).toHaveText('people keep objects because they fear losing their memories')
  await page.getByRole('button', { name: 'Suggest a change here' }).nth(1).click()
  await page.getByRole('button', { name: 'Accept', exact: true }).click()
  await expect(manuscript(page)).not.toContainText('fear losing')
  await expect(manuscript(page)).toContainText('An old letter is never just paper.')
})

test('the opinion and a conversation come back', async ({ page }) => {
  const sent = await fakeClaude(page, [
    () => ({ overview: 'A quiet, strong start.', strengths: ['The clocks'], priorities: [{ title: 'Grow the daughter', detail: 'She arrives late.', chapters: [3] }], chapterNotes: [{ chapter: 1, summary: 'Sets the scene.', note: 'Good.' }] }),
    () => 'Yes, see [2:1].\n\n- **One** reason',
    () => 'Because of the tin.',
  ])
  await openSample(page)
  await show(page, 'Editor')
  await page.getByRole('button', { name: /editor’s opinion/ }).click()
  await connect(page)
  await page.getByRole('button', { name: 'Read my book' }).click()
  await expect(page.getByText('A quiet, strong start.')).toBeVisible()
  await page.getByRole('button', { name: 'Back to all help' }).click()
  await page.getByRole('button', { name: /Ask a question/ }).click()
  await page.getByRole('button', { name: 'Is my opening strong enough?' }).click()
  await page.getByRole('button', { name: 'chapter 2, paragraph 1' }).click()
  await expect(page.getByRole('heading', { name: 'Chapter 2: The Letters' })).toBeVisible()
  await page.getByLabel('Your question').fill('Why?')
  await page.getByRole('button', { name: 'Ask', exact: true }).click()
  await expect(page.getByText('Because of the tin.')).toBeVisible()
  expect(sent[2].messages.map((m: { role: string }) => m.role)).toEqual(['user', 'assistant', 'user'])
})

test('chapters can be split, joined, deleted and brought back', async ({ page }) => {
  await openSample(page)
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  await manuscript(page).locator('p').nth(1).click()
  await page.getByRole('button', { name: 'Start new chapter here' }).click()
  await expect(page.getByLabel('Chapter title')).toHaveValue('New chapter')
  await expect(manuscript(page)).toContainText('He never fixed them.')
  await expect(manuscript(page)).not.toContainText('My grandfather')
  await page.getByRole('button', { name: 'Join to chapter before' }).click()
  await expect(manuscript(page)).toContainText('My grandfather')
  await expect(manuscript(page)).toContainText('He never fixed them.')
  await page.getByRole('button', { name: 'Delete chapter' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete chapter' }).click()
  await expect(page.getByLabel('Chapter title')).toHaveValue('Chapter 2: The Letters')
  await page.getByRole('button', { name: 'Undo' }).last().click()
  await expect(manuscript(page)).toContainText('My grandfather')
})

test('a rejected key is explained in plain words', async ({ page }) => {
  await page.route('https://api.anthropic.com/**', (r) =>
    r.fulfill({ status: 401, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }, json: { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } } }),
  )
  await page.goto('/')
  await page.getByRole('button', { name: 'Settings' }).click()
  await connect(page)
  await expect(page.getByRole('alert')).toContainText('did not accept your key')
})

test('the book can be saved for Pages', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'canShare', { value: () => false }))
  await openSample(page)
  await page.getByRole('button', { name: 'Save or share' }).click()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Save for Pages or Word' }).click()
  // WebKit on Linux puts underscores in place of spaces.
  expect((await download).suggestedFilename().replaceAll('_', ' ')).toBe('The Clock Shed (sample).docx')
})

/** Stands in for ChatGPT: a page where the copied message can be checked and an answer copied. */
async function fakeChatGPT(page: Page, context: import('@playwright/test').BrowserContext) {
  await context.route('https://chatgpt.com/**', (r) => r.fulfill({ contentType: 'text/html', body: 'ChatGPT' }))
  await page.addInitScript(() => {
    const w = window as any
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (t: string) => void localStorage.setItem('clip', t),
        readText: async () => localStorage.getItem('clip') ?? '',
      },
    })
    w.clip = () => localStorage.getItem('clip')
  })
  const copied = () => page.evaluate(() => localStorage.getItem('clip')!)
  return {
    copied,
    async carry(answer: string) {
      const opened = page.waitForEvent('popup')
      await page.getByRole('link', { name: 'Copy and open ChatGPT' }).click()
      await (await opened).close()
      const prompt = await copied()
      await page.evaluate((a) => localStorage.setItem('clip', a), answer)
      return prompt
    },
  }
}

test('a free ChatGPT account can suggest corrections by copy and paste', async ({ page, context }) => {
  const chat = await fakeChatGPT(page, context)
  await openSample(page)
  await show(page, 'Editor')
  await page.getByRole('button', { name: /Fix spelling and grammar/ }).click()
  await page.getByRole('button', { name: 'Use ChatGPT' }).click()
  await page.getByRole('button', { name: 'Check it' }).click()
  await expect(page.getByRole('button', { name: 'Paste the answer' })).toBeDisabled()

  const answer = '```\nEDIT\nPARAGRAPH: 1\nORIGINAL: he could not bare to throw away\nREPLACEMENT: he could not bear to throw away\nKIND: spelling\nWHY: “Bear” means to put up with.\n```'
  const prompt = await chat.carry('')
  expect(prompt).toContain('[1] My grandfather kept a shed')
  await page.getByRole('button', { name: 'Paste the answer' }).click()
  await expect(page.getByRole('alert')).toContainText('nothing to paste yet')
  await page.evaluate((p) => localStorage.setItem('clip', p), prompt)
  await page.getByRole('button', { name: 'Paste the answer' }).click()
  await expect(page.getByRole('alert')).toContainText('That is the question')

  // The iPad may close the app while ChatGPT is open.
  await page.waitForTimeout(300)
  await page.evaluate((a) => localStorage.setItem('clip', a), answer)
  await page.reload()
  await page.getByRole('button', { name: 'Paste the answer' }).click()
  await expect(page.getByText('Your editor suggested 1 change.')).toBeVisible()
  await page.getByRole('button', { name: 'Accept', exact: true }).click()
  await expect(manuscript(page)).toContainText('could not bear to throw away')
})

test('notes can be brought over from ChatGPT and are used afterwards', async ({ page, context }) => {
  const chat = await fakeChatGPT(page, context)
  await openSample(page)
  await show(page, 'Editor')
  await page.getByRole('button', { name: /Tell your editor how you like to work/ }).click()
  await page.getByRole('button', { name: 'Bring my notes from ChatGPT' }).click()
  expect(await chat.carry('```\nKeep British spelling. Never cut the clocks.\n```')).toContain('Using your memory of me')
  await page.getByRole('button', { name: 'Paste the answer' }).click()
  await expect(page.getByLabel('What should your editor know?')).toHaveValue('Keep British spelling. Never cut the clocks.')
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  await page.getByRole('button', { name: /Find repeated ideas/ }).click()
  await page.getByRole('button', { name: 'Use ChatGPT' }).click()
  await page.getByRole('button', { name: 'Whole book' }).click()
  await page.getByRole('button', { name: 'Look for repeats' }).click()
  const prompt = await chat.carry(
    'OVERALL: One idea returns.\n\nREPEAT\nTHEME: Objects hold memories\nEXPLANATION: The same point.\nADVICE: Keep one.\nIMPORTANCE: high\nPLACE: 1:3 | we hold on to things because we are afraid of forgetting | first\nPLACE: 2:3 | people keep objects because they fear losing their memories | again',
  )
  expect(prompt).toContain('Never cut the clocks.')
  await page.getByRole('button', { name: 'Paste the answer' }).click()
  await expect(page.getByRole('heading', { name: 'Objects hold memories' })).toBeVisible()
})
