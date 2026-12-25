import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

export interface Mark {
  id: string
  from: number
  to: number
  active: boolean
  kind?: 'dup'
}

const key = new PluginKey<DecorationSet>('highlights')

/** Underlines suggested changes without touching the text itself. */
export const Highlights = Extension.create<{ onPick: (id: string) => void }>({
  name: 'highlights',
  addOptions: () => ({ onPick: () => {} }),
  addProseMirrorPlugins() {
    const { onPick } = this.options
    return [
      new Plugin({
        key,
        state: {
          init: () => DecorationSet.empty,
          apply(tr, old) {
            const marks = tr.getMeta(key) as Mark[] | undefined
            if (!marks) return old.map(tr.mapping, tr.doc)
            return DecorationSet.create(
              tr.doc,
              marks.map((m) => Decoration.inline(m.from, m.to, { class: `${m.kind ?? 'hl'}${m.active ? ' active' : ''}` }, { id: m.id })),
            )
          },
        },
        props: {
          decorations: (state) => key.getState(state),
          handleClick(view, pos) {
            // A suggested change sits on top of a duplicate's highlight, so it wins.
            const hits = key.getState(view.state)?.find(pos, pos) ?? []
            const id = (d: Decoration) => (d.spec as { id: string }).id
            const hit = hits.find((d) => !id(d).startsWith('dup:')) ?? hits[0]
            if (hit) onPick(id(hit))
            return false
          },
        },
      }),
    ]
  },
})

export const highlightKey = key
