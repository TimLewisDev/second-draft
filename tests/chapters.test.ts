import { expect, test } from 'vitest'
import { splitIntoChapters } from '../src/lib/chapters'
import { h, p } from './helpers'

const titles = (nodes: Parameters<typeof splitIntoChapters>[0]) => splitIntoChapters(nodes).map((d) => d.title)

test('finds plain-text chapter titles', () => {
  expect(titles([p('Chapter 1'), p('One.'), p('CHAPTER TWO – THE ROAD'), p('Two.'), p('Epilogue'), p('End.')])).toEqual([
    'Chapter 1',
    'CHAPTER TWO – THE ROAD',
    'Epilogue',
  ])
})

test('a single chapter file keeps its title', () => {
  const [d] = splitIntoChapters([p('CHAPTER ONE – SETTING OUT', 'bold'), p(''), p('It began.')])
  expect(d).toEqual({ title: 'CHAPTER ONE – SETTING OUT', content: [p('It began.')] })
})

test('sentences about chapters are not titles', () => {
  expect(titles([p('Chapter one'), p('Chapter two was hard to write, he said.'), p('Part one of me agreed.'), p('Chapter two'), p('Text.')])).toEqual([
    'Chapter one',
    'Chapter two',
  ])
})

test('joins a title on the line below', () => {
  expect(titles([h('Chapter 1'), h('The Storm', 2), p('Rain.'), h('Chapter 2'), p('Sun.')])).toEqual(['Chapter 1: The Storm', 'Chapter 2'])
})

test('uses heading styles when there are no numbered titles', () => {
  expect(titles([p('For Mum'), h('Arrivals'), p('a'), h('A detail', 2), p('b'), h('Departures'), p('c')])).toEqual(['Opening pages', 'Arrivals', 'Departures'])
})

test('unnumbered headings between chapters become chapters, but subheadings do not', () => {
  expect(titles([h('Chapter 1'), p('a'), h('Inside', 2), p('b'), h('A Letter Home'), p('c'), h('Chapter 2'), p('d')])).toEqual([
    'Chapter 1',
    'A Letter Home',
    'Chapter 2',
  ])
})

test('ignores a contents page, with or without page numbers', () => {
  const body = [p('Chapter 1'), p('a'), p('Chapter 2'), p('b'), p('Chapter 3'), p('c')]
  expect(titles([p('Contents'), p('Chapter 1\t3'), p('Chapter 2\t9'), ...body])).toEqual(['Opening pages', 'Chapter 1', 'Chapter 2', 'Chapter 3'])
  const bare = titles([p('Contents'), p('Chapter 1'), p('Chapter 2'), p('Chapter 3'), ...body])
  expect(bare).toEqual(['Opening pages', 'Chapter 1', 'Chapter 2', 'Chapter 3'])
})

test('text without any chapters stays whole', () => {
  expect(splitIntoChapters([p('Just this.')])).toEqual([{ title: 'Chapter 1', content: [p('Just this.')] }])
})

test('no words are lost', () => {
  const nodes = [p('Front'), h('Chapter 1'), p('a'), h('Sub', 2), p('b'), p('Part Two'), h('Chapter 2'), p('c')]
  const kept = splitIntoChapters(nodes).flatMap((d) => [d.title, ...d.content.map((n) => n.content?.[0]?.text)])
  for (const n of nodes) expect(kept).toContain(n.content![0]!.text)
})
