# Second Draft

An iPad app for reading, editing and refining a book with an AI editor. It works with any book, and is made for writers rather than technical people.

- **Opens your book** from Pages, Word, Markdown or plain text, and finds the chapters for you.
- **Fixes spelling and grammar** as suggestions you accept or turn down one by one.
- **Finds duplicate paragraphs** that more or less say the same thing, highlights them, and lets you fix, keep or talk over each one.
- **Follows your editorial direction**, a page of standing instructions for each book that you can write, refine, or bring over from ChatGPT.
- **Gives an editor's opinion** of the whole book, and answers questions about it.
- **Saves back** to a Word file that Pages opens.

## Put it on your iPad

1. Open the app's web address in Safari.
2. Tap Share, then **Add to Home Screen**.
3. Open Second Draft from its new icon, and add your book there.

When a new version is published, the app offers an **Update now** button. Your books stay where they are.

## Getting help from an AI

| | Free account | Claude key |
|---|---|---|
| What you need | A free ChatGPT or Claude account | A paid key from [platform.claude.com](https://platform.claude.com/settings/keys) |
| How it works | The app writes the message. You paste it into the chat, and paste the answer back | Automatic |
| How much it reads | About 6,000 words at a time. Longer books go across in parts, then everything is compared together | The whole book |

A free chat account cannot be connected directly, because [Anthropic](https://code.claude.com/docs/en/legal-and-compliance) does not allow it and [OpenAI](https://help.openai.com/en/articles/20001542-using-your-chatgpt-plan-in-other-apps-and-sites) offers plan use in other apps only to Plus and Pro.

## Where your book is kept

Books, backups and the Claude key are stored on your device. This project has no server. Text leaves the device only when you ask for help: to Anthropic if you use a key, or to the chat app you paste it into. Deleting the app deletes its books, so use **Back up** often.

**Never add a manuscript or a key to this repository. It is public.**

If you host the app on GitHub Pages, every site under the same `github.io` address shares browser storage. Publish only sites you trust there.

## For developers

Needs Node 22.

```sh
npm install
npm run dev        # run it locally
npm test           # unit tests
npm run build && npm run test:e2e   # tests in an iPad-sized WebKit browser
```

Every push to `main` is tested and then published to GitHub Pages by [publish.yml](.github/workflows/publish.yml). In the repository's Settings, under Pages, set the source to **GitHub Actions** once.

| Path | What is there |
|---|---|
| `src/lib/pages.ts` | Reads Apple Pages files |
| `src/lib/chapters.ts` | Finds chapters |
| `src/lib/text.ts` | Locates and applies edits without losing formatting |
| `src/lib/ai.ts` | Prompts, and requests to Claude |
| `src/lib/paste.ts` | Copy and paste with a free chat account |
| `src/ui/` | Screens |

Second Draft is not affiliated with Apple, Anthropic or OpenAI.
