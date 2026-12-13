import { EditorView, keymap, drawSelection, dropCursor, highlightActiveLine, lineNumbers } from "@codemirror/view"
import { EditorState, Compartment } from "@codemirror/state"
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands"
import {
  bracketMatching,
  foldGutter,
  foldKeymap,
  foldAll,
  unfoldAll,
  indentOnInput,
  HighlightStyle,
  syntaxHighlighting,
  syntaxTree,
} from "@codemirror/language"
import { lintGutter } from "@codemirror/lint"
import { tags as t } from "@lezer/highlight"
import {
  godotResource,
  godotResourceLanguage,
  validateGodotResource,
} from "../dist/index.js"
import { samples } from "./samples.js"

// The page toggles a `dark` class on <body>, and the editor chrome is styled
// with CSS variables in index.html. Only the syntax colors need swapping here.
const lightHighlight = HighlightStyle.define([
  { tag: t.definitionKeyword, color: "#a21caf", fontWeight: "600" },
  { tag: t.keyword, color: "#a21caf", fontWeight: "600" },
  { tag: t.attributeName, color: "#b45309" },
  { tag: t.propertyName, color: "#0f766e" },
  { tag: t.typeName, color: "#2563eb" },
  { tag: t.special(t.typeName), color: "#9333ea", fontWeight: "600" },
  { tag: t.function(t.variableName), color: "#7c3aed" },
  { tag: t.variableName, color: "#1f2937" },
  { tag: t.standard(t.variableName), color: "#0369a1" },
  { tag: t.constant(t.variableName), color: "#a16207" },
  { tag: t.annotation, color: "#b45309" },
  { tag: t.self, color: "#b91c1c" },
  { tag: t.string, color: "#15803d" },
  { tag: t.special(t.string), color: "#0e7490", fontStyle: "italic" },
  { tag: t.number, color: "#c2410c" },
  { tag: t.bool, color: "#b91c1c" },
  { tag: t.null, color: "#6b7280", fontStyle: "italic" },
  { tag: t.atom, color: "#c2410c", fontStyle: "italic" },
  { tag: t.color, color: "#a16207" },
  { tag: t.lineComment, color: "#6b7280", fontStyle: "italic" },
  { tag: t.comment, color: "#6b7280", fontStyle: "italic" },
  { tag: t.definitionOperator, color: "#475569" },
  { tag: t.operator, color: "#475569" },
  { tag: [t.paren, t.squareBracket, t.brace], color: "#64748b" },
  { tag: t.punctuation, color: "#64748b" },
  { tag: t.separator, color: "#94a3b8" },
  { tag: t.meta, color: "#6b7280" },
])

const darkHighlight = HighlightStyle.define([
  { tag: t.definitionKeyword, color: "#f0abfc", fontWeight: "600" },
  { tag: t.keyword, color: "#f0abfc", fontWeight: "600" },
  { tag: t.attributeName, color: "#fcd34d" },
  { tag: t.propertyName, color: "#7dd3fc" },
  { tag: t.typeName, color: "#93c5fd" },
  { tag: t.special(t.typeName), color: "#d8b4fe", fontWeight: "600" },
  { tag: t.function(t.variableName), color: "#c4b5fd" },
  { tag: t.variableName, color: "#e2e8f0" },
  { tag: t.standard(t.variableName), color: "#7dd3fc" },
  { tag: t.constant(t.variableName), color: "#fde68a" },
  { tag: t.annotation, color: "#fcd34d" },
  { tag: t.self, color: "#fca5a5" },
  { tag: t.string, color: "#86efac" },
  { tag: t.special(t.string), color: "#67e8f9", fontStyle: "italic" },
  { tag: t.number, color: "#fdba74" },
  { tag: t.bool, color: "#fca5a5" },
  { tag: t.null, color: "#94a3b8", fontStyle: "italic" },
  { tag: t.atom, color: "#fdba74", fontStyle: "italic" },
  { tag: t.color, color: "#fde68a" },
  { tag: t.lineComment, color: "#64748b", fontStyle: "italic" },
  { tag: t.comment, color: "#64748b", fontStyle: "italic" },
  { tag: t.definitionOperator, color: "#cbd5e1" },
  { tag: t.operator, color: "#cbd5e1" },
  { tag: [t.paren, t.squareBracket, t.brace], color: "#94a3b8" },
  { tag: t.punctuation, color: "#94a3b8" },
  { tag: t.separator, color: "#64748b" },
  { tag: t.meta, color: "#94a3b8" },
])

const highlightConfig = new Compartment()
const darkConfig = new Compartment()

const editorHost = document.querySelector("#editor")
const status = document.querySelector("#status")
const fileLabel = document.querySelector("#file")
const tabs = document.querySelector("#tabs")
const problemList = document.querySelector("#problem-list")
const problemCount = document.querySelector("#problem-count")

const baseExtensions = [
  lineNumbers(),
  highlightActiveLine(),
  drawSelection(),
  dropCursor(),
  history(),
  foldGutter(),
  bracketMatching(),
  indentOnInput(),
  lintGutter(),
  keymap.of([...defaultKeymap, ...historyKeymap, ...foldKeymap, indentWithTab]),
  EditorView.lineWrapping,
  EditorView.updateListener.of((update) => {
    if (update.docChanged) report()
  }),
]

function extensionsFor(sample) {
  return [
    ...baseExtensions,
    godotResource(),
    highlightConfig.of(syntaxHighlighting(dark ? darkHighlight : lightHighlight)),
    darkConfig.of(EditorView.darkTheme.of(dark)),
  ]
}

let dark = false
let current = 0
let lastDiagnostics = []

const view = new EditorView({
  state: EditorState.create({ doc: samples[0].doc, extensions: extensionsFor(samples[0]) }),
  parent: editorHost,
})

// Count the parser's error nodes for the mounted language. This is the same
// check `npm test` uses, exposed in the footer.
function parserErrors() {
  const tree = syntaxTree(view.state)
  let cursor = tree.cursor()
  let errors = 0
  do {
    if (cursor.type.isError) errors++
  } while (cursor.next())
  return { errors, complete: tree.length == view.state.doc.length }
}

function renderProblems(diagnostics) {
  problemList.replaceChildren()
  problemCount.textContent = String(diagnostics.length)
  problemCount.dataset.severity = diagnostics.some((d) => d.severity === "error")
    ? "error"
    : diagnostics.length
      ? "warning"
      : "ok"

  if (!diagnostics.length) {
    const item = document.createElement("li")
    item.className = "problem-empty"
    item.textContent = "No problems. Try the broken.tscn sample."
    problemList.append(item)
    return
  }

  for (const diagnostic of diagnostics) {
    const line = view.state.doc.lineAt(diagnostic.from)
    const column = diagnostic.from - line.from + 1
    const item = document.createElement("li")
    item.className = "problem " + diagnostic.severity
    item.dataset.from = String(diagnostic.from)
    const badge = document.createElement("span")
    badge.className = "severity"
    badge.textContent = diagnostic.severity
    const message = document.createElement("span")
    message.className = "message"
    message.textContent = diagnostic.message
    const where = document.createElement("span")
    where.className = "where"
    where.textContent = `${line.number}:${column}`
    item.append(badge, message, where)
    problemList.append(item)
  }
}

// Report parser errors and semantic diagnostics, so the preview doubles as a
// smoke test for both halves of the package.
function report() {
  const { errors, complete } = parserErrors()
  status.textContent = errors
    ? `${errors} parser error node${errors == 1 ? "" : "s"}${complete ? "" : ", partial tree"}`
    : "no parser error nodes"
  status.dataset.errors = String(errors)
  status.classList.toggle("bad", errors > 0)

  lastDiagnostics = validateGodotResource(view.state)
  renderProblems(lastDiagnostics)
}

function loadSample(index) {
  const sample = samples[index]
  if (!sample) return
  current = index
  view.setState(EditorState.create({ doc: sample.doc, extensions: extensionsFor(sample) }))
  fileLabel.textContent = sample.file
  for (const button of tabs.querySelectorAll("[data-sample]"))
    button.classList.toggle("active", Number(button.dataset.sample) == index)
  report()
}

function setTheme(next) {
  dark = next
  view.dispatch({
    effects: [
      highlightConfig.reconfigure(syntaxHighlighting(dark ? darkHighlight : lightHighlight)),
      darkConfig.reconfigure(EditorView.darkTheme.of(dark)),
    ],
  })
  document.body.classList.toggle("dark", dark)
  document.querySelector("#theme").textContent = dark ? "Light theme" : "Dark theme"
}

for (const [index, sample] of samples.entries()) {
  const button = document.createElement("button")
  button.dataset.sample = String(index)
  button.textContent = sample.tab
  button.addEventListener("click", () => loadSample(index))
  tabs.append(button)
}

problemList.addEventListener("click", (event) => {
  const item = event.target.closest(".problem")
  if (!item) return
  const from = Number(item.dataset.from)
  view.dispatch({
    selection: { anchor: from },
    effects: EditorView.scrollIntoView(from, { y: "center" }),
  })
  view.focus()
})

document.querySelector("#theme").addEventListener("click", () => setTheme(!dark))
document.querySelector("#fold").addEventListener("click", () => foldAll(view))
document.querySelector("#unfold").addEventListener("click", () => unfoldAll(view))

loadSample(0)

// Hooks for automated verification.
window.demo = {
  view,
  samples,
  loadSample,
  setTheme,
  report,
  errors: () => Number(status.dataset.errors),
  problems: () => lastDiagnostics,
  tree: () => syntaxTree(view.state).toString(),
  language: () => "resource",
  languageName: godotResourceLanguage.name,
}
