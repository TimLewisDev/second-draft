import JSZip from 'jszip'
import type { Doc } from '../types'

/*
 * Reads the text of an Apple Pages document in the browser.
 *
 * A .pages file is a zip of .iwa files. Each one is a series of Snappy-compressed blocks
 * holding protobuf messages. Apple does not publish the format, so this reads only what a
 * manuscript needs (text, paragraph styles, bold, italic) and reports what it leaves out.
 */

export class PagesError extends Error {
  constructor(readonly reason: 'locked' | 'old' | 'unreadable') {
    super(reason)
  }
}

type Field = number | Uint8Array
type Message = Record<number, Field[]>
interface Stored {
  type: number
  data: Uint8Array
}

const BODY = 0
const FOOTNOTE = 2
const TEXT_BOX = 3
const TEXT_TYPES = [2001, 2005]
const TABLE_TYPE = 6000

function varint(b: Uint8Array, at: number): [value: number, next: number] {
  let value = 0
  let scale = 1
  for (let i = at; i < b.length; i++) {
    value += (b[i]! & 127) * scale
    if (b[i]! < 128) return [value, i + 1]
    scale *= 128
  }
  throw new PagesError('unreadable')
}

function unsnap(d: Uint8Array): Uint8Array {
  let [length, p] = varint(d, 0)
  const out = new Uint8Array(length)
  let q = 0
  const little = (n: number) => {
    let v = 0
    for (let i = 0; i < n; i++) v += d[p++]! * 256 ** i
    return v
  }
  while (p < d.length) {
    const tag = d[p++]!
    const kind = tag & 3
    if (kind === 0) {
      let n = tag >> 2
      if (n >= 60) n = little(n - 59)
      n++
      out.set(d.subarray(p, p + n), q)
      p += n
      q += n
      continue
    }
    const n = kind === 1 ? ((tag >> 2) & 7) + 4 : (tag >> 2) + 1
    const back = kind === 1 ? ((tag >> 5) << 8) | d[p++]! : little(kind === 2 ? 2 : 4)
    for (let i = 0; i < n; i++, q++) out[q] = out[q - back]!
  }
  return out
}

function decode(b: Uint8Array): Message {
  const m: Message = {}
  let p = 0
  while (p < b.length) {
    let key: number
    ;[key, p] = varint(b, p)
    const wire = key & 7
    let value: Field
    if (wire === 0) [value, p] = varint(b, p)
    else if (wire === 2) {
      let n: number
      ;[n, p] = varint(b, p)
      value = b.subarray(p, p + n)
      p += n
    } else if (wire === 1 || wire === 5) {
      const n = wire === 1 ? 8 : 4
      value = b.subarray(p, p + n)
      p += n
    } else throw new PagesError('unreadable')
    ;(m[key >>> 3] ??= []).push(value)
  }
  return m
}

const num = (m: Message | undefined, f: number) => {
  const v = m?.[f]?.[0]
  return typeof v === 'number' ? v : undefined
}
const sub = (m: Message | undefined, f: number) => {
  const v = m?.[f]?.[0]
  return v instanceof Uint8Array ? decode(v) : undefined
}
const str = (m: Message | undefined, f: number) => {
  const v = m?.[f]?.[0]
  return v instanceof Uint8Array ? new TextDecoder().decode(v) : undefined
}

function readArchive(file: Uint8Array, objects: Map<number, Stored>) {
  const blocks: Uint8Array[] = []
  for (let p = 0; p < file.length; ) {
    if (file[p] !== 0) throw new PagesError('unreadable')
    const n = file[p + 1]! | (file[p + 2]! << 8) | (file[p + 3]! << 16)
    blocks.push(unsnap(file.subarray(p + 4, p + 4 + n)))
    p += 4 + n
  }
  const all = new Uint8Array(blocks.reduce((n, b) => n + b.length, 0))
  let at = 0
  for (const b of blocks) {
    all.set(b, at)
    at += b.length
  }
  for (let p = 0; p < all.length; ) {
    let n: number
    ;[n, p] = varint(all, p)
    const header = decode(all.subarray(p, p + n))
    p += n
    const id = num(header, 1)
    ;(header[2] ?? []).forEach((raw, i) => {
      const info = decode(raw as Uint8Array)
      const size = num(info, 3) ?? 0
      if (i === 0 && id !== undefined) objects.set(id, { type: num(info, 1) ?? 0, data: all.subarray(p, p + size) })
      p += size
    })
  }
}

export interface PagesResult {
  nodes: Doc[]
  title: string
  pictures: number
  tables: number
  footnotes: number
  textBoxes: number
  trackedDeletions: boolean
}

export async function readPages(data: ArrayBuffer): Promise<PagesResult> {
  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(data)
  } catch {
    throw new PagesError('unreadable')
  }
  if (zip.file(/\.iwpv2$/).length) throw new PagesError('locked')
  const nested = zip.file(/(^|\/)Index\.zip$/)[0]
  if (nested) zip = await JSZip.loadAsync(await nested.async('arraybuffer'))
  const archives = zip.file(/\.iwa$/).filter((f) => !f.name.includes('__MACOSX'))
  if (!archives.length) throw new PagesError(zip.file(/index\.(xml|apxl)(\.gz)?$/).length ? 'old' : 'unreadable')

  const objects = new Map<number, Stored>()
  for (const f of archives) readArchive(await f.async('uint8array'), objects)

  const texts = [...objects.values()]
    .filter((o) => TEXT_TYPES.includes(o.type))
    .map((o) => {
      const m = decode(o.data)
      const text = (m[3] ?? []).map((t) => new TextDecoder().decode(t as Uint8Array)).join('')
      return { m, text, kind: num(m, 1) ?? BODY }
    })
  const body = texts.filter((t) => t.kind === BODY).sort((a, b) => b.text.length - a.text.length)[0]
  if (!body?.text.trim()) throw new PagesError('unreadable')

  const messages = new Map<number, Message>()
  const get = (id: number) => {
    const o = objects.get(id)
    if (!o) return undefined
    if (!messages.has(id)) messages.set(id, decode(o.data))
    return messages.get(id)
  }
  const parent = (id: number) => num(sub(sub(get(id), 1), 3), 1)
  /** A style inherits whatever it does not set itself. */
  const chain = (id: number | undefined) => {
    const ids: number[] = []
    for (let i = id; i !== undefined && !ids.includes(i); i = parent(i)) ids.push(i)
    return ids
  }
  const property = (id: number | undefined, field: number) => {
    for (const i of chain(id)) {
      const v = num(sub(get(i), 11), field)
      if (v !== undefined) return v
    }
    return undefined
  }
  const styleName = (id: number | undefined) => {
    for (const i of chain(id)) {
      const s = sub(get(i), 1)
      const key = str(s, 2)?.split('style-').pop()
      const name = key || str(s, 1)
      if (name) return name
    }
    return ''
  }

  /** The first label a list style uses: none, picture, bullet or number. */
  const listKind = (id: number | undefined) => {
    for (const i of chain(id)) {
      const label = get(i)?.[11]?.[0]
      if (label === undefined) continue
      const type = typeof label === 'number' ? label : label[0]
      return type === 3 ? 'orderedList' : type ? 'bulletList' : null
    }
    return null
  }

  /** Attribute tables list where each value starts; it runs until the next entry. */
  const table = (field: number) =>
    (sub(body.m, field)?.[1] ?? [])
      .map((e) => decode(e as Uint8Array))
      .map((e) => ({ at: num(e, 1) ?? 0, id: num(sub(e, 2), 1) }))
      .sort((a, b) => a.at - b.at)
  const reader = (field: number) => {
    const rows = table(field)
    let i = -1
    return (at: number) => {
      while (i + 1 < rows.length && rows[i + 1]!.at <= at) i++
      return rows[i]?.id
    }
  }
  const paragraphStyle = reader(5)
  const listStyle = reader(7)
  const characterStyle = reader(8)
  const deletion = reader(22)

  const nodes: Doc[] = []
  let title = ''
  let trackedDeletions = false
  let pictures = 0
  let content: Doc[] = []
  let run = ''
  let runStyle: number | undefined
  let paraStyle: number | undefined
  let paraList: number | undefined

  const flushRun = () => {
    if (!run) return
    const on = (field: number) => (property(runStyle, field) ?? property(paraStyle, field) ?? 0) > 0
    const heading = headingLevel(styleName(paraStyle)) > 0
    const marks = [
      ...(on(1) && !heading ? [{ type: 'bold' }] : []),
      ...(on(2) ? [{ type: 'italic' }] : []),
      ...(on(12) ? [{ type: 'strike' }] : []),
      ...(on(11) ? [{ type: 'underline' }] : []),
    ]
    content.push({ type: 'text', text: run, ...(marks.length && { marks }) })
    run = ''
  }
  const flushParagraph = () => {
    flushRun()
    const name = styleName(paraStyle)
    const level = headingLevel(name)
    const text = content.map((c) => c.text ?? ' ').join('').trim()
    const list = listKind(paraList)
    if (/^title$/i.test(name) && text && !title && !nodes.some((n) => n.content)) title = text
    else if (level) nodes.push({ type: 'heading', attrs: { level }, content })
    else if (list && text) {
      const item = { type: 'listItem', content: [{ type: 'paragraph', content }] }
      const last = nodes.at(-1)
      if (last?.type === list) last.content!.push(item)
      else nodes.push({ type: list, content: [item] })
    } else nodes.push({ type: 'paragraph', ...(content.length && { content }) })
    content = []
  }

  const { text } = body
  let atStart = true
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    const p = paragraphStyle(i)
    const l = listStyle(i)
    const s = characterStyle(i)
    const deleted = deletion(i) !== undefined
    if (atStart) {
      paraStyle = p
      paraList = l
      atStart = false
    }
    if (deleted) {
      trackedDeletions = true
      continue
    }
    // Paragraph, page, column and section breaks all end a paragraph.
    if (c === '\n' || c === '\r' || c === '\u2029' || (c >= '\u0004' && c <= '\u0006') || c === '\f') {
      flushParagraph()
      atStart = true
      continue
    }
    if (c === '\u2028' || c === '\v') {
      flushRun()
      content.push({ type: 'hardBreak' })
      continue
    }
    if (c === '\ufffc') {
      pictures++
      continue
    }
    if (c < ' ' && c !== '\t') continue
    if (s !== runStyle) {
      flushRun()
      runStyle = s
    }
    run += c
  }
  if (!atStart) flushParagraph()

  const filled = (kind: number) => texts.filter((t) => t.kind === kind && t.text.trim()).length
  const tables = [...objects.values()].filter((o) => o.type === TABLE_TYPE).length
  return {
    nodes,
    title,
    pictures: Math.max(0, pictures - tables),
    tables,
    footnotes: filled(FOOTNOTE),
    textBoxes: filled(TEXT_BOX),
    trackedDeletions,
  }
}

function headingLevel(style: string) {
  const m = /^heading(?:\s*(\d))?$/i.exec(style)
  return m ? Math.min(Number(m[1] ?? 1), 3) : 0
}
