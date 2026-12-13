# CHANGELOG

## 0.2.0

- Semantic validation (`validateGodotResource`, `godotResourceLinter`, `@codemirror/lint`):
  parser error nodes, missing/duplicate values and attributes, required and unknown section
  attributes, class existence, resource id resolution, node paths and parents, connections,
  `editable` targets, constructors (exact engine arity and argument kinds), `Object(...)`
  properties, and `res://`/`user://`/`uid://` syntax.
- Shipped class metadata generated from `doc/classes` and `modules/*/doc_classes`
  (1105 classes, including `GDScript`), with `isGodotNodeClass`/`isGodotResourceClass`/
  `isGodotObjectClass` helpers and a regeneration script.
- Decorations for resource strings: `res://`/`user://` paths, `uid://` identifiers and
  backslash escapes (`.cm-godot-resource-path`, `.cm-godot-uid`, `.cm-godot-escape`).
- Binary resource header reader for `RSRC`, `RSCC` and `GDSC`
  (`isBinaryGodotResource`, `readGodotBinaryHeader`, `describeGodotBinary`).
- Recovery improvements: `key =` before the next section header no longer swallows it, and
  unterminated strings stop before a following header outside code containers.
- Literal newlines inside double-quoted strings (as Godot saves rich-text values) are parsed
  as one string instead of being mistaken for section headers.
- Validation accepts `format=3` and `format=4` (Godot 4.5+ writes 4), reports newer formats,
  and allows node overrides and paths inside instanced scenes.
- New options on `godotResource()`: `decorations`, `lint`, `classes`, `checkUnusedResources`,
  `resolveResource`, `maxDiagnostics` and `delay`.
- Scope note: this package covers the resource format only. `.gd` and `.gdshader` support lives
  in `@fazelstudio/codemirror-lang-gdscript` and `@fazelstudio/codemirror-lang-gdshader`;
  inline `script/source` and `code` strings stay plain strings here.
- Runtime tests for all of the above (63 tests total) and a demo with a diagnostics panel.

## 0.1.0

- Lezer grammar for the Godot 4 text resource format: `.tscn`, `.escn`, `.tres`,
  `project.godot`, `.cfg`, `.import`, `.gdextension`.
- `godotResource()` (`LanguageSupport`) and `godotResourceLanguage` (`LRLanguage`).
- Highlighting for section headers, attribute keys, property keys, variant
  constructors, resource references, strings, StringNames, numbers, `inf`/`nan`,
  booleans, `null`, color literals and `;` comments.
- Indentation for multi-line arrays, dictionaries, constructors and `Object(...)`,
  folding for sections and bracketed values, `;` comments, bracket closing.
- Fixture tests for the format plus language-support tests.
