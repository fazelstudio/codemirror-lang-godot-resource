import { syntaxTree } from "@codemirror/language"
import { Decoration, EditorView, ViewPlugin } from "@codemirror/view"
import { RESOURCE_PATH_RE as PATH_RE, UID_RE, unescapeGodotString } from "./string-utils.js"

// Decorations for things the resource grammar deliberately leaves as strings:
// `res://`/`user://` paths, `uid://` identifiers and backslash escapes. These
// belong to the Godot resource format itself.
//
// Values such as `script/source` or `code` stay plain strings: their languages
// are separate packages, so they are never tokenized here.

const PATH_CLASS = "cm-godot-resource-path"
const UID_CLASS = "cm-godot-uid"
const ESCAPE_CLASS = "cm-godot-escape"

const ESCAPE_RE = /\\(?:[\\"'nrtbfav]|u[0-9a-fA-F]{4}|U[0-9a-fA-F]{8}|x[0-9a-fA-F]{2})/g

// A String node includes its quotes; a StringName node starts with `&"`/`@"`.
// Both are handled by scanning the raw text, so no unescaping is required for
// the marks below except to find paths that contain escaped characters.
function rawStringContent(state, node) {
  const text = state.sliceDoc(node.from, node.to)
  if (node.name === "StringName") return { raw: text, start: node.from }
  if (text.length >= 2 && text[0] === '"' && text[text.length - 1] === '"')
    return { raw: text.slice(1, -1), start: node.from + 1 }
  return { raw: text, start: node.from }
}

function mapRange(map, from, to) {
  if (to <= from || !map.length) return null
  const first = map[from]
  const last = map[to - 1]
  if (!first || !last) return null
  return { from: first[0], to: Math.max(last[1], first[1]) }
}

function overlaps(ranges, from, to) {
  for (const range of ranges) if (from < range.to && to > range.from) return true
  return false
}

function collectStringMarks(state, node, ranges) {
  const content = rawStringContent(state, node)
  if (!content) return

  for (const match of content.raw.matchAll(ESCAPE_RE)) {
    const from = content.start + match.index
    const to = from + match[0].length
    if (!overlaps(ranges, from, to)) ranges.push({ from, to, class: ESCAPE_CLASS })
  }

  // Escaped text can shift offsets, so paths are matched in the unescaped
  // string and mapped back to the raw document.
  const { text, map } = unescapeGodotString(content.raw, content.start)
  for (const match of text.matchAll(PATH_RE)) {
    const range = mapRange(map, match.index, match.index + match[0].length)
    if (range && !overlaps(ranges, range.from, range.to))
      ranges.push({ ...range, class: PATH_CLASS })
  }
  for (const match of text.matchAll(UID_RE)) {
    const range = mapRange(map, match.index, match.index + match[0].length)
    if (range && !overlaps(ranges, range.from, range.to))
      ranges.push({ ...range, class: UID_CLASS })
  }
}

function buildDecorations(view) {
  const state = view.state
  const ranges = []
  const cursor = syntaxTree(state).cursor()
  do {
    if (cursor.name === "String" || cursor.name === "StringName")
      collectStringMarks(state, cursor.node, ranges)
  } while (cursor.next())

  ranges.sort((a, b) => a.from - b.from || a.to - b.to)
  const decorations = []
  let lastTo = -1
  for (const range of ranges) {
    if (range.from < lastTo || range.to <= range.from) continue
    decorations.push(Decoration.mark({ class: range.class }).range(range.from, range.to))
    lastTo = range.to
  }
  return Decoration.set(decorations, true)
}

class ResourceHighlighter {
  constructor(view) {
    this.decorations = buildDecorations(view)
  }

  update(update) {
    if (update.docChanged || update.viewportChanged || update.transactions.some((tr) => tr.reconfigured))
      this.decorations = buildDecorations(update.view)
  }
}

const resourceTheme = EditorView.baseTheme({
  ".cm-godot-resource-path": { color: "#0369a1", textDecoration: "underline" },
  ".cm-godot-uid": { color: "#7c3aed", textDecoration: "underline" },
  ".cm-godot-escape": { color: "#b45309" },
  "&dark .cm-godot-resource-path": { color: "#7dd3fc" },
  "&dark .cm-godot-uid": { color: "#d8b4fe" },
  "&dark .cm-godot-escape": { color: "#fcd34d" },
})

export function godotResourceDecorations() {
  return [
    ViewPlugin.fromClass(ResourceHighlighter, { decorations: (plugin) => plugin.decorations }),
    resourceTheme,
  ]
}
