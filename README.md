# @fazelstudio/codemirror-lang-godot-resource

[![npm version](https://img.shields.io/npm/v/@fazelstudio/codemirror-lang-godot-resource.svg)](https://www.npmjs.com/package/@fazelstudio/codemirror-lang-godot-resource)

Godot 4 scene, resource and project configuration support for the
[CodeMirror](https://codemirror.net/) code editor. It parses the `.tscn`, `.escn`,
`.tres`, `project.godot`, `.cfg`, `.import` and `.gdextension` files saved by Godot with a
hand-written [Lezer](https://lezer.codemirror.net/) grammar, and provides syntax highlighting,
indentation, folding, comment/bracket handling, semantic diagnostics, and marks for
`res://`/`user://` paths and `uid://` identifiers.

This package covers the **resource format only**. GDScript (`.gd`) and the Godot shading
language (`.gdshader`, `.gdshaderinc`) are separate packages with their own grammars:

| File | Package |
| --- | --- |
| `.tscn`, `.escn`, `.tres`, `project.godot`, `.cfg`, `.import`, `.gdextension` | this package |
| `.gd` | [`@fazelstudio/codemirror-lang-gdscript`](https://www.npmjs.com/package/@fazelstudio/codemirror-lang-gdscript) |
| `.gdshader`, `.gdshaderinc` | [`@fazelstudio/codemirror-lang-gdshader`](https://www.npmjs.com/package/@fazelstudio/codemirror-lang-gdshader) |

The package also includes a reader for the headers of binary `.scn`/`.res` files.

This code is released under an MIT license.

## Usage

```js
import { EditorView, basicSetup } from "codemirror"
import { godotResource } from "@fazelstudio/codemirror-lang-godot-resource"

new EditorView({
  doc: `[gd_scene load_steps=2 format=3 uid="uid://cecaux1sm7mo0"]

[ext_resource type="Script" path="res://player.gd" id="1_abc"]

[node name="Player" type="CharacterBody2D"]
script = ExtResource("1_abc")
speed = 400.0
`,
  extensions: [basicSetup, godotResource()],
  parent: document.body,
})
```

`godotResource()` installs two things: the resource language with its path/UID decorations and
the semantic linter. Both extras can be turned off:

```js
godotResource({ decorations: false, lint: false })
godotResource({ lint: { checkUnusedResources: true, classes: ["MyStudioNode"] } })
```

The language does not decide which file uses it. Map the file extension yourself, for example:

```js
import { godotResource } from "@fazelstudio/codemirror-lang-godot-resource"

const extensions = {
  ".tscn": godotResource(),
  ".escn": godotResource(),
  ".tres": godotResource(),
  "project.godot": godotResource(),
  ".cfg": godotResource(),
  ".import": godotResource(),
  ".gdextension": godotResource(),
}
```

## API

| Export | Description |
| --- | --- |
| `godotResource(options?)` | `LanguageSupport` for the text resource format. Installs the decorations and the linter by default. |
| `godotResourceLanguage` | The underlying `LRLanguage`, for parser configuration or `languageData`. |
| `validateGodotResource(state, options?)` | Runs the semantic checks and returns `Diagnostic[]` (`0`-based ranges, `source: "godot-resource"`). |
| `godotResourceLinter(options?)` | The `@codemirror/lint` extension on its own (the same checks, debounced). |
| `isBinaryGodotResource(data)` | `true` for `RSRC`, `RSCC` and `GDSC` headers. |
| `readGodotBinaryHeader(data)` | Header metadata for binary resources, or `null` for text. |
| `describeGodotBinary(data)` | One-line human-readable description of a binary header. |

The TypeScript interfaces `GodotResourceOptions`, `GodotLintOptions` and `GodotBinaryHeader`
describe the option objects and the binary header.

### Language data

- `commentTokens: { line: ";" }`
- `closeBrackets: { brackets: ["(", "[", "{", '"'] }`
- Indentation for multi-line arrays, dictionaries, variant constructors and `Object(...)`.
- Sections (`[node ...]` plus its entries) and multi-line arrays/dictionaries/constructors fold.

## Decorations

String literals are decorated without changing the tree:

| Class | What it marks |
| --- | --- |
| `cm-godot-resource-path` | `res://` and `user://` paths |
| `cm-godot-uid` | `uid://…` identifiers |
| `cm-godot-escape` | backslash escapes (`\"`, `\n`, `\uXXXX`, …) |

The classes are stable, so you can restyle them with `EditorView.theme` or `EditorView.baseTheme`.
Disable them with `godotResource({ decorations: false })`.

Code that appears inside a resource string (`script/source = "…"`, `code = "…"`) is **not**
tokenized here: those are GDScript and shading-language sources, and their highlighting comes
from the packages listed at the top of this file.

## Semantic validation

`validateGodotResource` and `godotResourceLinter` check the document against the Godot 4
format and class reference:

- Parser error nodes, properties without a value, duplicate properties and attributes.
- Missing required section attributes (`type` on resources, `name` on nodes, `path` on
  `editable`, and so on) and unknown attributes such as `parent` on a `[gd_scene]`.
- `format=3`/`format=4` headers (warns on Godot 3 files and errors on newer formats), numeric
  `load_steps`, `index`, `flags`, `binds`/`unbinds` and `groups` types.
- Node overrides inside instanced scenes (nodes without `type` whose parent comes from an
  `instance`) are accepted.
- Node and resource class names against a shipped list generated from Godot's `doc/classes`
  and `modules/*/doc_classes` (1105 classes in the 4.8 snapshot, including `GDScript`).
- `ExtResource`/`SubResource` ids: declarations, kind mismatches, undeclared references and,
  with `checkUnusedResources`, ids that are never referenced.
- Node paths: reserved characters, duplicate paths, a single root, missing parents, owners,
  connection endpoints and `editable` targets.
- Constructors: exact argument counts from `VariantParser::parse_value` (`Vector2(1, 2)`,
  `Transform3D` with 12 numbers, `Color` with 4, `RID()`), plus argument types and unknown
  constructor/class names.
- `Object(...)` classes, duplicate object properties and the `script` property.
- `res://`, `user://` and `uid://` syntax: empty paths, backslashes, `//`, `..` escapes and
  malformed UIDs.

Options:

| Option | Default | Meaning |
| --- | --- | --- |
| `classes` | `[]` | Extra class names for project-specific types. |
| `checkUnusedResources` | `false` | Report declared ids that nothing references. |
| `resolveResource(path, info)` | – | Return a message or `false` for a missing `res://`/`user://` path; called for paths in strings and attributes. |
| `maxDiagnostics` | `200` | Cap one lint pass. |
| `delay` | `250` | Debounce for `godotResourceLinter` only. |

The linter works on the editor state, so it can also be run from a command line on a parsed
document. Diagnostics are ordinary CodeMirror diagnostics: use `lintGutter()` and `lintKeymap`
to show markers and jump between them.

## Binary resources

`.scn` and `.res` files are binary Variant streams, so they cannot be edited as text. The
header reader exposes what is useful for file pickers and viewers:

```js
import { readGodotBinaryHeader, describeGodotBinary } from "@fazelstudio/codemirror-lang-godot-resource"

const header = readGodotBinaryHeader(await file.arrayBuffer())
// { binary: true, magic: "RSRC", engine: { major: 4, minor: 8 }, type: "PackedScene",
//   formatVersion: 3, uid: 1234, flags: { ... }, byteLength: 12345 }
describeGodotBinary(buffer) // "PackedScene - Godot 4.8 binary resource, format 3, little-endian"
```

`RSCC` (block-compressed) files expose the compression envelope (`compressionMode`,
`blockSize`, `uncompressedSize`) without decompressing the payload. Truncated headers are
reported with `truncated: true`. Text files return `null`.

## File extensions

| File | Description |
| --- | --- |
| `.tscn` | Text scene |
| `.escn` | Exported text scene |
| `.tres` | Text resource |
| `project.godot` | Project configuration (`ConfigFile`) |
| `.cfg` | Other `ConfigFile` files, e.g. `export_presets.cfg` |
| `.import` | Import settings for a source asset |
| `.gdextension` | GDExtension library configuration |

`.gd` and `.gdshader`/`.gdshaderinc` are not part of this package; see the table at the top.

## Behaviour at the edges

- The grammar is deliberately lenient so that half-typed documents still produce a useful
  tree. It accepts a few forms the engine does not write (for example `Array([1, 2])` without
  a type parameter); semantic checks cover the common engine rules but are not a replacement
  for opening the file in Godot.
- An entry whose value is unfinished at the end of a line (`key =`) recovers at the next
  section header, and an unterminated string stops before a following section header unless it
  belongs to a code container. A truncated array or dictionary still reports a syntax error
  but does not damage the following section.
- Inline code strings (`script/source`, `code`) are treated as plain resource strings: no
  tokenizing, no bracket matching inside them. Use the GDScript and gdshader packages if you
  need to edit that code.
- Binary files are metadata-only; their bodies are not decoded.
- Path existence is only checked when you pass `resolveResource`; the linter never touches the
  filesystem.
- The class snapshot follows Godot `master` (4.8 at the time of writing). Regenerate it with
  `npm run generate:classes -- <ref>` when you target a different engine version.

## Development

```sh
npm install
npm run build:grammar   # src/godot-resource.grammar -> src/parser.js
npm run build           # dist/index.js, dist/index.cjs, dist/index.d.ts
npm test                # 63 tests: fixtures, semantic checks, decorations, binary headers
npm run demo            # build everything and serve demo/ on http://localhost:4173/
npm run generate:classes -- master   # refresh src/godot-classes.js from Godot
```

`demo/` is a browser preview that mounts a real `EditorView` with this package, five sample
resource documents (including a deliberately broken scene), a light/dark toggle and a live
diagnostics panel. Screenshots taken from it are kept in `shots/`.
