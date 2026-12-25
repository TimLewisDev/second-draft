import { EditorState } from '@tiptap/pm/state'
import { expect, test } from 'vitest'
import { toNode } from '../src/lib/schema'
import { countWords, locate, matchQuoteStyle, paragraphs, replaceText } from '../src/lib/text'
import type { Doc } from '../src/types'
import { p } from './helpers'

const doc = (...content: Doc[]) => toNode({ type: 'doc', content })
function change(content: Doc[], quote: string, replacement: string, hint = 1) {
  const state = EditorState.create({ doc: doc(...content) })
  const place = locate(state.doc, quote, hint)!
  return replaceText(state.tr, place, replacement).doc
}

test('finds text despite curly quotes, and gives exact positions', () => {
  const d = doc(p('First.'), p('She said, “it’s late”.'))
  const place = locate(d, `"it's late"`, 2)!
  expect(d.textBetween(place.from, place.to)).toBe('“it’s late”')
})

test('finds text that has moved to another paragraph', () => {
  expect(locate(doc(p('New.'), p('Old words here.')), 'Old words', 1)?.paragraph.number).toBe(2)
})

test('never guesses between two matches', () => {
  expect(locate(doc(p('the cat and the dog')), 'the', 1)).toBeNull()
  expect(locate(doc(p('x'), p('same line'), p('same line')), 'same line', 1)).toBeNull()
  expect(locate(doc(p('x')), 'missing', 1)).toBeNull()
  expect(locate(doc(p('x')), '  ', 1)).toBeNull()
})

test('changing one word keeps italics elsewhere in the sentence', () => {
  const line: Doc = {
    type: 'paragraph',
    content: [
      { type: 'text', text: 'He could not ' },
      { type: 'text', text: 'bare', marks: [{ type: 'bold' }] },
      { type: 'text', text: ' to read ' },
      { type: 'text', text: 'Emma', marks: [{ type: 'italic' }] },
      { type: 'text', text: ' again.' },
    ],
  }
  const after = change([line], 'He could not bare to read Emma again.', 'He could not bear to read Emma again.')
  expect(after.textContent).toBe('He could not bear to read Emma again.')
  const marked = (type: string) => {
    let text = ''
    after.descendants((n) => void (n.marks.some((m) => m.type.name === type) && (text += n.text)))
    return text
  }
  expect(marked('italic')).toBe('Emma')
  expect(marked('bold')).toBe('bear')
})

test('handles several changes, additions and deletions at once', () => {
  expect(change([p('They was going the the shop yesterday')], 'They was going the the shop yesterday', 'They were going to the shop, yesterday.').textContent).toBe(
    'They were going to the shop, yesterday.',
  )
})

test('deleting a whole paragraph removes it', () => {
  expect(paragraphs(change([p('One.'), p('Two.'), p('Three.')], 'Two.', '', 2)).map((x) => x.text)).toEqual(['One.', 'Three.'])
  expect(change([p('Only.')], 'Only.', '').childCount).toBe(1)
})

test('new quotes match the author’s curly ones', () => {
  expect(matchQuoteStyle(`"It's fine," she said ('really')`, 'an author’s page')).toBe('“It’s fine,” she said (‘really’)')
  expect(matchQuoteStyle(`it's`, 'plain')).toBe(`it's`)
})

test('counts words in any language', () => {
  expect(countWords('It’s a well-known café – truly.')).toBe(5)
})
