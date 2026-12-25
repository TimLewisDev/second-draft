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

const twins = {
  overall: 'One idea comes back.',
  findings: [
    {
      theme: 'Objects hold memories',
      explanation: 'Both say the same.',
      advice: 'Keep the letters.',
      importance: 'high',
      passages: [
        { chapter: 1, paragraph: 3, quote: 'we hold on to things because we are afraid of forgetting', note: 'First' },
        { chapter: 2, paragraph: 3, quote: 'people keep objects because they fear losing their memories', note: 'Again' },
      ],
    },
    {
      theme: 'A broken clock is right twice a day',
      explanation: 'The same saying.',
      advice: 'Keep both.',
      importance: 'low',
      passages: [
        { chapter: 1, paragraph: 2, quote: 'a broken clock was still right twice a day', note: 'First' },
        { chapter: 3, paragraph: 3, quote: 'a broken clock is right twice a day', note: 'Again' },
      ],
    },
  ],
}
const findDuplicates = async (page: Page) => {
  await openSample(page)
  await show(page, 'Editor')
  await page.getByRole('button', { name: /Find duplicate paragraphs/ }).click()
  await connect(page)
  await page.getByRole('button', { name: 'Look for duplicates' }).click()
  await expect(page.getByRole('heading', { name: 'Objects hold memories' })).toBeVisible()
}

test('duplicates are highlighted, and can be fixed, undone or kept', async ({ page }) => {
  await fakeClaude(page, [() => twins])
  await findDuplicates(page)
  await expect(page.locator('.dup')).toHaveCount(2)
  await expect(page.locator('.dup.active')).toContainText('we hold on to things')
  await expect(page.getByText('2 of 2 duplicates left to decide')).toBeVisible()

  await page.getByRole('button', { name: 'Yes, fix this duplicate' }).click()
  await page.getByRole('button', { name: 'Keep this one, remove the other' }).nth(1).click()
  await expect(page.getByRole('heading', { name: 'A broken clock is right twice a day' })).toBeVisible()
  await expect(manuscript(page)).not.toContainText('we hold on to things')
  await page.getByRole('button', { name: 'Undo' }).last().click()
  await expect(manuscript(page)).toContainText('we hold on to things')
  await expect(page.getByRole('heading', { name: 'Objects hold memories' })).toBeVisible()

  await page.getByRole('button', { name: 'No, keep them all' }).click()
  await page.getByRole('button', { name: 'No, keep them all' }).click()
  await expect(page.getByText('You have been through them all.')).toBeVisible()
  await expect(page.locator('.dup')).toHaveCount(0)
  await expect(manuscript(page)).toContainText('we hold on to things')
})

test('a duplicate can be talked over, then settled', async ({ page }) => {
  const sent = await fakeClaude(page, [
    () => twins,
    () => 'The second one is stronger.',
    (task) => {
      expect(task).toContain('The second one is stronger.')
      return { edits: [{ chapter: 1, ...edit(3, 'I have come to think that we hold on to things because we are afraid of forgetting. The clocks', 'The clocks') }] }
    },
  ])
  await findDuplicates(page)
  await page.getByRole('button', { name: 'Talk it over' }).click()
  await page.getByRole('button', { name: 'Which one is stronger?' }).click()
  await expect(page.getByText('The second one is stronger.')).toBeVisible()
  expect(JSON.stringify(sent[1])).toContain('Objects hold memories')
  await page.getByRole('button', { name: 'Suggest the change' }).click()
  await page.getByRole('button', { name: 'Use this change' }).click()
  await expect(page.getByRole('heading', { name: 'A broken clock is right twice a day' })).toBeVisible()
  await expect(manuscript(page)).not.toContainText('afraid of forgetting')
  await expect(manuscript(page)).toContainText('The clocks were not clocks to him.')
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
    async carry(answer: string | ((prompt: string) => string)) {
      const opened = page.waitForEvent('popup')
      await page.getByRole('link', { name: 'Copy and open ChatGPT' }).click()
      await (await opened).close()
      const prompt = await copied()
      await page.evaluate((a) => localStorage.setItem('clip', a), typeof answer === 'string' ? answer : answer(prompt))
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

test('editorial direction comes from ChatGPT, can be refined, and guides what follows', async ({ page, context }) => {
  const chat = await fakeChatGPT(page, context)
  await openSample(page)
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('dialog').getByRole('button', { name: /No instructions yet/ }).click()
  await page.getByRole('button', { name: 'Bring my instructions from ChatGPT' }).click()
  expect(await chat.carry('```\nKeep British spelling. Never cut the clocks.\n```')).toContain('Using your memory of me')
  await page.getByRole('button', { name: 'Paste the answer' }).click()
  await expect(page.getByRole('textbox', { name: 'Editorial direction', exact: true })).toHaveValue('Keep British spelling. Never cut the clocks.')

  // Not set up yet, so the app asks how to get help first.
  await page.getByRole('button', { name: 'Suggest a new version' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Use ChatGPT' }).click()
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  await page.getByLabel('What would you like different?').fill('Be firmer')
  await page.getByRole('button', { name: 'Suggest a new version' }).click()
  expect(await chat.carry('```\nAlways keep British spelling. Never cut the clocks.\n```')).toContain('Be firmer')
  await page.getByRole('button', { name: 'Paste the answer' }).click()
  await page.getByRole('button', { name: 'Use this version' }).click()
  await expect(page.getByRole('textbox', { name: 'Editorial direction', exact: true })).toHaveValue('Always keep British spelling. Never cut the clocks.')

  await page.getByRole('button', { name: 'Back to all help' }).click()
  await page.getByRole('button', { name: /Find duplicate paragraphs/ }).click()
  await page.getByRole('button', { name: 'Look for duplicates' }).click()
  const prompt = await chat.carry(
    'OVERALL: One idea returns.\n\nREPEAT\nTHEME: Objects hold memories\nEXPLANATION: The same point.\nADVICE: Keep one.\nIMPORTANCE: high\nPLACE: 1:3 | we hold on to things because we are afraid of forgetting | first\nPLACE: 2:3 | people keep objects because they fear losing their memories | again',
  )
  expect(prompt).toContain('Always keep British spelling.')
  await page.getByRole('button', { name: 'Paste the answer' }).click()
  await expect(page.getByRole('heading', { name: 'Objects hold memories' })).toBeVisible()

  await page.getByRole('button', { name: 'Talk it over in ChatGPT' }).click()
  expect(await chat.carry('EDIT\nPARAGRAPH: 2:3\nORIGINAL: It struck me then that people keep objects because they fear losing their memories. An old\nREPLACEMENT: An old\nKIND: repetition\nWHY: Said before.')).toContain('write it up')
  await page.getByRole('button', { name: 'Paste the answer' }).click()
  await page.getByRole('button', { name: 'Use this change' }).click()
  await expect(page.getByText('You have been through them all.')).toBeVisible()
})

test('a long book goes across to a free account in parts, and keeps its place', async ({ page, context }) => {
  const chat = await fakeChatGPT(page, context)
  await page.goto('/')
  const filler = 'and the days went by in much the same way as before '.repeat(12)
  const text = [1, 2, 3].map((c) => `# Chapter ${c}\n\n${Array.from({ length: 20 }, (_, i) => `Scene ${c}-${i + 1}${i % 2 ? '' : '\u2028'} ${filler}`).join('\n\n')}`).join('\n\n')
  await page.locator('input[type=file]').first().setInputFiles({ name: 'long.md', mimeType: 'text/markdown', buffer: Buffer.from(text) })
  await page.getByRole('button', { name: 'Save my book' }).click()
  await show(page, 'Editor')
  await page.getByRole('button', { name: /Find duplicate paragraphs/ }).click()
  await page.getByRole('button', { name: 'Use ChatGPT' }).click()
  await expect(page.getByText(/Takes \d short messages/)).toBeVisible()
  await page.getByRole('button', { name: 'Look for duplicates' }).click()
  const dialog = page.getByRole('dialog')
  const step = async () => (await dialog.getByText(/Message \d+ of \d+/).textContent())!.match(/\d+/g)!.map(Number) as [number, number]
  const [, count] = await step()
  expect(count).toBeGreaterThan(3)
  for (let i = 1; i <= count - 2; i++) {
    expect((await step())[0]).toBe(i)
    await chat.carry((prompt) => [...prompt.matchAll(/^\[(\d+:\d+)\] (Scene \d-\d+)/gm)].map((m) => `POINT: ${m[2]} | ${m[1]}`).join('\n'))
    await page.getByRole('button', { name: 'Paste the answer' }).click()
    if (i === 1) {
      await expect(dialog.getByText('Message 2 of')).toBeVisible()
      await expect(dialog.getByRole('status')).toContainText('That answer is saved')
      // Pasting the first answer a second time is an easy slip.
      const again = await chat.copied()
      await chat.carry(again)
      await page.getByRole('button', { name: 'Paste the answer' }).click()
      await expect(dialog.getByRole('status')).toContainText('already added that answer')
      await expect(page.getByRole('alert')).toHaveCount(0)
      // An answer in the wrong layout comes with a message that puts it right.
      await chat.carry('POINT: Onions need butter')
      await page.getByRole('button', { name: 'Paste the answer' }).click()
      await expect(page.getByRole('alert')).toContainText('could not tell which paragraphs')
      await expect(dialog).toContainText('on 1 line, starting “POINT: Onions need butter”')
      await expect(page.getByRole('button', { name: 'Skip this part for now' })).toBeVisible()
      await page.getByRole('button', { name: 'Copy the fix-it message' }).click()
      await expect(page.getByRole('button', { name: 'Copied. Now go to ChatGPT' })).toBeVisible()
      expect(await chat.copied()).toContain('exactly this layout')
      await dialog.getByRole('button', { name: 'Carry on later' }).click()
      await page.getByRole('button', { name: 'Continue' }).click()
    }
  }
  await expect(dialog).toContainText('compares what every part says')
  await chat.carry('MATCH: 1, 41')
  await page.getByRole('button', { name: 'Paste the answer' }).click()
  await expect(dialog).toContainText('Last one.')
  expect(await chat.carry('OVERALL: One scene returns.\nREPEAT\nTHEME: The same days\nEXPLANATION: Same.\nADVICE: Cut one.\nIMPORTANCE: high\nPLACE: 1:1 | Scene 1-1 and the days went by | a\nPLACE: 3:1 | Scene 3-1 and the days went by | b')).toContain('Scene 3-1')
  await page.getByRole('button', { name: 'Paste the answer' }).click()
  await expect(page.getByRole('heading', { name: 'The same days' })).toBeVisible()
  await expect(page.locator('.dup.active')).toContainText('Scene 1-1')
})

test('settings compare the version with the latest, and can update', async ({ page }) => {
  await page.route('**/version.json*', (r) => r.fulfill({ json: { number: '999', built: '1 Jan 2030, 09:00' } }))
  await openSample(page)
  await page.getByRole('button', { name: 'Settings' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('Your version')
  await expect(dialog).toContainText('999')
  await page.unroute('**/version.json*')
  const reopened = page.waitForEvent('load')
  await dialog.getByRole('button', { name: 'Update now' }).click()
  await reopened
  // The book is still there, and this time there is nothing newer.
  await page.getByRole('button', { name: /The Clock Shed/ }).click()
  await page.getByRole('button', { name: 'Settings' }).click()
  await expect(dialog).toContainText('You have the latest version.')
})
