import { parser } from "../src/parser.js"
import { fileTests } from "@lezer/generator/dist/test"
import { godotResourceLanguage } from "../dist/index.js"
import * as fs from "fs"
import * as path from "path"
import { fileURLToPath } from "url"
import { EditorState } from "@codemirror/state"
import { foldable, getIndentation } from "@codemirror/language"
import { classHighlighter, highlightTree, tags } from "@lezer/highlight"

const caseDir = path.dirname(fileURLToPath(import.meta.url))
for (const file of fs.readdirSync(caseDir)) {
  if (!/\.txt$/.test(file)) continue
  const name = /^[^.]*/.exec(file)[0]
  describe(name, () => {
    for (const { name, run } of fileTests(fs.readFileSync(path.join(caseDir, file), "utf8"), file))
      it(name, () => run(parser))
  })
}

// The language wrapper adds indentation, folding and language data on top of
// the raw parser. These checks exercise that wiring.
describe("language support", () => {
  const state = (doc) =>
    EditorState.create({ doc, extensions: [godotResourceLanguage] })

  it("folds a section from the end of its header line", () => {
    const doc = `[node name="Player" type="Node2D"]
position = Vector2(1, 2)
script = ExtResource("1_x")

[node name="Other"]
`
    const st = state(doc)
    const range = foldable(st, 0, doc.indexOf("\n"))
    if (!range) throw new Error("section on line 1 should be foldable")
    if (range.from != doc.indexOf("\n")) throw new Error("fold should start after the header line")
    if (range.to != doc.indexOf("\n\n")) throw new Error("fold should end at the last entry of the section")
  })

  it("does not fold a section without body", () => {
    const doc = `[node name="Player" type="Node2D"]

[node name="Other"]
`
    if (foldable(state(doc), 0, doc.indexOf("\n"))) throw new Error("empty section should not be foldable")
  })

  it("folds multi-line dictionaries and arrays", () => {
    const doc = `[resource]
data = {
"a": 1,
"b": 2
}
list = [
1,
2,
]
`
    const st = state(doc)
    const dictLine = st.doc.line(3)
    if (!foldable(st, dictLine.from, dictLine.to)) throw new Error("dictionary should be foldable")
    const listLine = st.doc.line(7)
    if (!foldable(st, listLine.from, listLine.to)) throw new Error("array should be foldable")
  })

  it("indents dictionary content and closing brace", () => {
    const doc = `[resource]
data = {
"a": 1
}
`
    const st = state(doc)
    const content = doc.indexOf('"a"')
    const closing = doc.indexOf("}")
    if (getIndentation(st, content) != 2)
      throw new Error("dictionary entry should indent by one unit, got " + getIndentation(st, content))
    if (getIndentation(st, closing) != 0)
      throw new Error("closing brace should align with the entry, got " + getIndentation(st, closing))
  })

  it("applies the documented highlight tags", () => {
    const doc = `[node name="Ball" type="RigidBody3D"]
groups = ["enemies"]
script = ExtResource("1_x")
animation = &"walk"
shape = CapsuleShape3D()
weight = -1.5
ratio = inf
tint = #ff0000
enabled = true
; done
`
    const tree = godotResourceLanguage.parser.parse(doc)
    const highlighter = {
      style: (tags) => tags.map((tag) => "tag:" + tag.id).join(" "),
    }
    const spans = []
    highlightTree(tree, highlighter, (from, to, classes) => spans.push({ from, to, classes }))
    const classFor = (needle) => {
      const index = doc.indexOf(needle)
      if (index < 0) throw new Error("missing sample text " + needle)
      const span = spans.find((s) => s.from == index && s.to == index + needle.length)
      return span ? span.classes : ""
    }
    const expectTag = (needle, tag) => {
      const want = "tag:" + tag.id
      const got = classFor(needle)
      if (got != want) throw new Error(`${needle} should have tag ${want}, got "${got}"`)
    }
    // Section headers and their attributes.
    expectTag("node", tags.definitionKeyword)
    expectTag("name", tags.attributeName)
    expectTag('"Ball"', tags.string)
    expectTag("CapsuleShape3D", tags.typeName)
    // Entries.
    expectTag("groups", tags.propertyName)
    expectTag("ExtResource", tags.special(tags.typeName))
    expectTag("&\"walk\"", tags.special(tags.string))
    expectTag("-1.5", tags.number)
    expectTag("inf", tags.atom)
    expectTag("#ff0000", tags.color)
    expectTag("true", tags.bool)
    expectTag("; done", tags.lineComment)
  })

  it("uses semicolon comments and bracket closing", () => {
    const st = state("[resource]\n")
    const comments = st.languageDataAt("commentTokens", 0)
    if (!comments.length || comments[0].line != ";") throw new Error("line comment token should be ';'")
    const bracketSets = st.languageDataAt("closeBrackets", 0)
    const brackets = bracketSets[0]?.brackets || []
    for (const bracket of ["(", "[", "{", '"'])
      if (!brackets.includes(bracket)) throw new Error("missing closing bracket for " + bracket)
  })

  it("parses CRLF documents without errors", () => {
    const doc = '[node name="A"]\r\nscript/source = "line1\r\nline2"\r\nvalue = 1\r\n'
    const tree = parser.parse(doc)
    let cursor = tree.cursor()
    const errors = []
    do {
      if (cursor.type.isError) errors.push(cursor.from)
    } while (cursor.next())
    if (errors.length) throw new Error("unexpected error nodes at " + errors.join(", "))
  })
})
