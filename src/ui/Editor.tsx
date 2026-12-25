import type { Editor as TiptapEditor } from '@tiptap/core'
import { EditorContent, useEditor, useEditorState } from '@tiptap/react'
import { useEffect, useRef } from 'react'
import { extensions } from '../lib/schema'
import type { Doc } from '../types'
import { Icon } from './common'
import { Highlights } from './highlights'

export interface Selected {
  text: string
  /** Paragraph numbers the selection touches. */
  paragraphs: number[]
}

interface Props {
  doc: Doc
  editable: boolean
  onChange: (doc: Doc) => void
  onReady: (editor: TiptapEditor | null) => void
  onSelect: (selected: Selected | null) => void
  onPick: (suggestionId: string) => void
  onSplit: () => void
}

/** Remount with a new `key` to show a different chapter. */
export function Editor(props: Props) {
  const latest = useRef(props)
  latest.current = props
  const editor = useEditor({
    extensions: [...extensions, Highlights.configure({ onPick: (id) => latest.current.onPick(id) })],
    content: props.doc,
    editable: props.editable,
    editorProps: {
      attributes: { class: 'manuscript', spellcheck: 'true', autocapitalize: 'sentences', role: 'textbox', 'aria-multiline': 'true', 'aria-label': 'Chapter text' },
    },
    onUpdate: ({ editor }) => latest.current.onChange(editor.getJSON()),
    onSelectionUpdate: ({ editor }) => {
      const { from, to } = editor.state.selection
      const text = editor.state.doc.textBetween(from, to, '\n', ' ').trim()
      if (!text) return latest.current.onSelect(null)
      const paragraphs: number[] = []
      let n = 0
      editor.state.doc.descendants((node, pos) => {
        if (!node.isTextblock) return true
        n++
        if (pos < to && pos + node.nodeSize > from + 1 && node.textContent.trim()) paragraphs.push(n)
        return false
      })
      latest.current.onSelect({ text, paragraphs })
    },
  })

  useEffect(() => {
    latest.current.onReady(editor)
    return () => latest.current.onReady(null)
  }, [editor])

  useEffect(() => {
    editor?.setEditable(props.editable, false)
  }, [editor, props.editable])

  return (
    <>
      {props.editable && editor && <Toolbar editor={editor} onSplit={props.onSplit} />}
      <EditorContent editor={editor} />
    </>
  )
}

function Toolbar({ editor, onSplit }: { editor: TiptapEditor; onSplit: () => void }) {
  const s = useEditorState({
    editor,
    selector: ({ editor }) => ({
      bold: editor.isActive('bold'),
      italic: editor.isActive('italic'),
      heading: editor.isActive('heading'),
      quote: editor.isActive('blockquote'),
      undo: editor.can().undo(),
      redo: editor.can().redo(),
    }),
  })
  const chain = () => editor.chain().focus()
  return (
    <div className="toolbar" role="toolbar" aria-label="Formatting" onMouseDown={(e) => e.preventDefault()}>
      <button className="icon-button" aria-label="Undo" disabled={!s.undo} onClick={() => chain().undo().run()}>
        <Icon name="undo" />
      </button>
      <button className="icon-button" aria-label="Redo" disabled={!s.redo} onClick={() => chain().redo().run()}>
        <Icon name="redo" />
      </button>
      <span className="divider" />
      <button aria-pressed={s.bold} aria-label="Bold" onClick={() => chain().toggleBold().run()}>
        <b>B</b>
      </button>
      <button aria-pressed={s.italic} aria-label="Italic" onClick={() => chain().toggleItalic().run()}>
        <i>I</i>
      </button>
      <button aria-pressed={s.heading} onClick={() => chain().toggleHeading({ level: 2 }).run()}>
        Heading
      </button>
      <button aria-pressed={s.quote} onClick={() => chain().toggleBlockquote().run()}>
        Quote
      </button>
      <span className="divider" />
      <button onClick={onSplit}>
        <Icon name="split" /> Start new chapter here
      </button>
    </div>
  )
}
