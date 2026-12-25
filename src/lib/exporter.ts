import type { Book, Chapter, Doc } from '../types'
import type { Backup } from './importer'

const safeName = (title: string) => title.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'My book'

export function backupFile(book: Book, chapters: Chapter[]): File {
  const data: Backup = { format: 'second-draft-backup', version: 1, book, chapters }
  const day = new Date().toLocaleDateString('en-CA')
  return new File([JSON.stringify(data)], `${safeName(book.title)} ${day}.seconddraft.json`, { type: 'application/json' })
}

export async function wordFile(book: Book, chapters: Chapter[]): Promise<File> {
  const d = await import('docx')
  const runs = (node: Doc): InstanceType<typeof d.TextRun>[] =>
    (node.content ?? []).flatMap((n) => {
      if (n.type === 'hardBreak') return [new d.TextRun({ break: 1 })]
      const has = (type: string) => n.marks?.some((m) => m.type === type)
      return [
        new d.TextRun({
          text: n.text ?? '',
          bold: has('bold'),
          italics: has('italic'),
          strike: has('strike'),
          underline: has('underline') ? {} : undefined,
        }),
      ]
    })
  const levels = [d.HeadingLevel.HEADING_2, d.HeadingLevel.HEADING_3, d.HeadingLevel.HEADING_4]
  let lists = 0
  const blocks = (node: Doc, extra: Record<string, unknown> = {}): InstanceType<typeof d.Paragraph>[] => {
    const kids = node.content ?? []
    switch (node.type) {
      case 'heading':
        return [new d.Paragraph({ heading: levels[((node.attrs?.level as number) ?? 1) - 1], children: runs(node) })]
      case 'horizontalRule':
        return [new d.Paragraph({ alignment: d.AlignmentType.CENTER, children: [new d.TextRun('* * *')] })]
      case 'blockquote':
        return kids.flatMap((k) => blocks(k, { ...extra, indent: { left: 720, right: 720 } }))
      case 'bulletList':
        return kids.flatMap((k) => blocks(k, { bullet: { level: 0 } }))
      case 'orderedList': {
        const instance = ++lists
        return kids.flatMap((k) => blocks(k, { numbering: { reference: 'numbers', level: 0, instance } }))
      }
      case 'listItem':
        return kids.flatMap((k) => blocks(k, extra))
      default:
        return [new d.Paragraph({ children: runs(node), spacing: { after: 160 }, ...extra })]
    }
  }
  const doc = new d.Document({
    title: book.title,
    creator: book.author || undefined,
    numbering: {
      config: [{ reference: 'numbers', levels: [{ level: 0, format: d.LevelFormat.DECIMAL, text: '%1.', style: { paragraph: { indent: { left: 720, hanging: 360 } } } }] }],
    },
    sections: [
      {
        children: [
          new d.Paragraph({ heading: d.HeadingLevel.TITLE, children: [new d.TextRun(book.title)] }),
          ...(book.author ? [new d.Paragraph({ children: [new d.TextRun(book.author)] })] : []),
          ...chapters.flatMap((c) => [
            new d.Paragraph({ heading: d.HeadingLevel.HEADING_1, pageBreakBefore: true, children: [new d.TextRun(c.title)] }),
            ...(c.doc.content ?? []).flatMap((n) => blocks(n)),
          ]),
        ],
      },
    ],
  })
  const blob = await d.Packer.toBlob(doc)
  return new File([blob], `${safeName(book.title)}.docx`, {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  })
}

/** Uses the iPad share sheet when there is one, and a normal download otherwise. */
export async function shareFile(file: File) {
  if (navigator.maxTouchPoints > 0 && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] })
      return true
    } catch (e) {
      if ((e as Error).name === 'AbortError') return false
    }
  }
  const url = URL.createObjectURL(file)
  const a = document.createElement('a')
  a.href = url
  a.download = file.name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
  return true
}
