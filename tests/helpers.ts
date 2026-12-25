import JSZip from 'jszip'
import type { Doc } from '../src/types'

export const p = (text: string, mark?: string): Doc => ({
  type: 'paragraph',
  ...(text && { content: [{ type: 'text', text, ...(mark && { marks: [{ type: mark }] }) }] }),
})
export const h = (text: string, level = 1): Doc => ({ type: 'heading', attrs: { level }, content: [{ type: 'text', text }] })

// --- A tiny writer for the Pages format, so tests never need a real manuscript ---

const varint = (n: number): number[] => (n < 128 ? [n] : [(n % 128) | 128, ...varint(Math.floor(n / 128))])
type Value = number | string | number[]
const field = (id: number, v: Value): number[] => {
  if (typeof v === 'number') return [...varint(id * 8), ...varint(v)]
  const bytes = typeof v === 'string' ? [...new TextEncoder().encode(v)] : v
  return [...varint(id * 8 + 2), ...varint(bytes.length), ...bytes]
}
const message = (...fields: [number, Value][]) => fields.flatMap(([id, v]) => field(id, v))

function archive(objects: { id: number; type: number; data: number[] }[]) {
  const plain = objects.flatMap(({ id, type, data }) => {
    const header = message([1, id], [2, message([1, type], [3, data.length])])
    return [...varint(header.length), ...header, ...data]
  })
  const blocks: number[] = []
  for (let i = 0; i < plain.length; i += 50) {
    const part = plain.slice(i, i + 50)
    const packed = [...varint(part.length), (part.length - 1) << 2, ...part]
    blocks.push(0, packed.length & 255, packed.length >> 8, 0, ...packed)
  }
  return new Uint8Array(blocks)
}

const table = (rows: [number, number | null][]) =>
  rows.flatMap(([at, id]) => field(1, message([1, at], ...(id === null ? [] : ([[2, message([1, id])]] as [number, Value][])))))

/** Styles: 10 body, 11 title, 12 heading 1, 13 a variation of body that is bold, 20 italic, 30 no list, 31 numbered. */
export async function fakePages(
  text: string,
  o: { paragraphs?: [number, number][]; characters?: [number, number | null][]; lists?: [number, number][]; deleted?: [number, number | null][] },
) {
  const style = (name: string, props: [number, Value][] = [], parent?: number) =>
    message([1, message([2, name], ...(parent ? ([[3, message([1, parent])]] as [number, Value][]) : []))], [11, message(...props)])
  const zip = new JSZip()
  zip.file(
    'Index/DocumentStylesheet.iwa',
    archive([
      { id: 10, type: 2022, data: style('text-20-paragraphstyle-Body 1', [[1, 0], [2, 0]]) },
      { id: 11, type: 2022, data: style('text-0-paragraphstyle-Title', [[1, 1]]) },
      { id: 12, type: 2022, data: style('text-11-paragraphstyle-Heading 1', [[1, 1]]) },
      { id: 13, type: 2022, data: message([1, message([3, message([1, 10])])], [11, message([1, 1])]) },
      { id: 20, type: 2021, data: style('text-1-characterstyle-Italic', [[2, 1]]) },
      { id: 30, type: 2023, data: message([1, message([2, 'text-0-liststyle-None'])], [11, 0]) },
      { id: 31, type: 2023, data: message([1, message([2, 'text-5-liststyle-Numbered'])], [11, 3]) },
    ]),
  )
  zip.file(
    'Index/Document.iwa',
    archive([
      { id: 1, type: 2001, data: message([1, 1], [3, 'A page header']) },
      {
        id: 2,
        type: 2001,
        data: message(
          [1, 0],
          [3, text],
          [5, table(o.paragraphs ?? [[0, 10]])],
          [7, table(o.lists ?? [[0, 30]])],
          [8, table(o.characters ?? [])],
          [22, table(o.deleted ?? [])],
        ),
      },
    ]),
  )
  return zip.generateAsync({ type: 'arraybuffer' })
}
