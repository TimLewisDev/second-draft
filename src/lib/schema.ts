import { getSchema } from '@tiptap/core'
import { Node } from '@tiptap/pm/model'
import StarterKit from '@tiptap/starter-kit'
import type { Doc } from '../types'

export const extensions = [
  StarterKit.configure({
    code: false,
    codeBlock: false,
    heading: { levels: [1, 2, 3] },
    link: { openOnClick: false, autolink: false },
  }),
]

export const schema = getSchema(extensions)

export const toNode = (doc: Doc) => Node.fromJSON(schema, doc)

export const emptyDoc = (): Doc => ({ type: 'doc', content: [{ type: 'paragraph' }] })
