# Decisions

Working notes for `@fazelstudio/codemirror-lang-godot-resource` 0.2.0: what the brief asked for,
what was changed, and why.

## Reference version

- **Godot 4.8-stable** (released 2026-12-10) is the reference for the format.
  `docs.godotengine.org/en/stable/` pointed at the 4.8 branch while this package was written.
- Sources consulted:
  - [`core/variant/variant_parser.cpp`](https://github.com/godotengine/godot/blob/4.8-stable/core/variant/variant_parser.cpp)
    — tokenizer, `parse_value`, `parse_tag`, `parse_tag_assign_eof`, `_parse_tag`.
  - [`scene/resources/resource_format_text.cpp`](https://github.com/godotengine/godot/blob/4.8-stable/scene/resources/resource_format_text.cpp)
    — how headers and entries are written (`" = "`, `property_name_encode`).
  - [`core/string/ustring.cpp`](https://github.com/godotengine/godot/blob/4.8-stable/core/string/ustring.cpp)
    — `String::property_name_encode`, which decides when a property key is quoted.
  - `docs.godotengine.org/en/stable/engine_details/file_formats/tscn.html` — TSCN format,
    node/connection attributes, `format=3`, deprecated `load_steps`, `unique_id`.
- No code or grammar was copied from community tree-sitter grammars; the Lezer grammar is written
  from the engine sources above.

## Followed exactly

- Lezer grammar (`.grammar`) + `@lezer/generator` + `@lezer/lr`; no `StreamParser`.
- One `LRLanguage` (`godotResourceLanguage`) and one `LanguageSupport` factory (`godotResource()`).
- Highlighting lives in `src/highlight.js` and is attached with
  `@external propSource godotResourceHighlighting from "./highlight.js"`.
- Indentation and folding are added in `src/index.ts` through
  `parser.configure({ props: [indentNodeProp…, foldNodeProp…] })`.
- Package layout, `package.json` fields, `dependencies` (not peer), `sideEffects: false`,
  export condition order `types` → `import` → `require`, and the mocha fixture runner follow
  the brief.
- Highlight tag mapping follows the table in B4 (`SectionTag` → `definitionKeyword`,
  `AttributeKey` → `attributeName`, `PropertyKey` → `propertyName`, `TypeName` → `typeName`,
  `ExtResource`/`SubResource`/`Object` → `special(typeName)`, …). `inf`/`nan`/`inf_neg` use
  `t.atom` (one consistent choice, as required).

## Adjustments and why

1. **External tokenizer for strings (`src/tokens.js`).** Godot strings may contain literal
   newlines and backslash escapes; a regular Lezer token expression cannot express that. The
   tokenizer is only used for `String` and `StringName` (`&"..."`, plus `@"..."` for Godot 3
   compatibility) and accepts an unterminated string up to end of input so recovery does not
   stall. The brief allows an external tokenizer where needed and only forbids one for
   indentation/newlines.
2. **Extra `Preamble` node.** `File { Preamble SectionBlock* }` with `Preamble { Entry* }`.
   With `File { Entry* SectionBlock* }` the parser has a real shift/reduce conflict after a
   section header, because a following entry could belong to the section or to the file. Making
   the pre-section entries a node of their own removes the conflict and keeps the useful shape
   (entries before the first section are exactly what `project.godot` has). The node is empty
   for files that start with a section.
3. **`PropertyKey` pattern.** Derived from the engine: `property_name_encode` only quotes a key
   when it contains `=`, `"`, `;`, `[`, `]`, whitespace or a non-ASCII character, so a bare key
   is printable ASCII except those characters. Implemented as the character-set
   `$[\u{21}\u{23}-\u{3a}\u{3c}\u{3e}-\u{5a}\u{5c}\u{5e}-\u{7e}]+`. Keys that do need quoting are
   parsed as `EntryKey { PropertyKey | String }`. Lezer token expressions do not support
   parenthesised groups or `!` applied to a repeated rule, hence the explicit ranges.
4. **`PropertyKey` is not listed in the `@precedence` block.** Listing it there (above
   `TypeName`) made the generated tokenizer refuse `InputEventKey` in
   `Object(InputEventKey, ...)` inside arrays and dictionaries. Only keyword tokens that share
   their spelling with `TypeName`/`ColorLiteral` are ordered.
5. **Hex color literals (`#ff0000`).** `variant_parser.cpp` has a `TK_COLOR` token, so
   `ColorLiteral` is accepted as a value and highlighted with `t.color` (an addition to the B4
   table, which does not list hex colors).
6. **`nil` accepted as `null`.** The engine accepts both spellings (`parse_value`).
7. **Typed containers.** `Array[T]([...])`, `Array[ExtResource("1_x")]([...])` and
   `Dictionary[K, V]({...})` are parsed because Godot 4 writes them, using the exact grammar the
   engine expects (`Array` `[` type `]` `(` `[` … `]` `)`).
8. **`Resource(...)` references** (`Resource("res://x.tres")`, `Resource("uid://…", "res://…")`)
   are parsed as `ResourceRef`, next to `ExtResource`/`SubResource`, because `parse_value`
   accepts them for hand-written or tool-generated files.
9. **Section tags with dots/colons** (`[preset.0.options]`, `[some.prop.Android]`) are part of
   the `SectionTag` token, matching `_parse_tag`, which appends `.`/`:` while reading the tag.
10. **Rollup config.** `input` is `"./src/index.ts"` and `external` checks for relative,
    absolute and Windows drive-letter paths. The brief's literal
    `(id) => !/^[./]/.test(id)` marks the entry (passed to the hook as an absolute path) as
    external, and Rollup fails with “Entry module … cannot be external”. The intent, “do not
    bundle dependencies”, is unchanged.
11. **`tslib` in `devDependencies`.** `@rollup/plugin-typescript` requires it at build time.
12. **Extra language-support tests.** Besides the `.txt` fixtures, `test/test-godot-resource.js`
    checks folding ranges, `getIndentation`, the real highlight tags (compared by tag id, not by
    CSS class, because e.g. `attributeName` has no class of its own in `classHighlighter`),
    language data (`;` comments, closing brackets) and CRLF documents.
13. **Fixture trees are grouped per category** (`headers`, `nodes`, `keys`, `values`,
    `containers`, `config`, `comments`, `recovery`), 23 cases in total, and each expected tree
    was reviewed against the engine sources before being recorded.
14. **Added a browser demo (`demo/`, `rollup.demo.config.mjs`).** The brief's checklist requires a
    manual check in a real `EditorView` with two themes; `npm run demo` bundles the page with
    Rollup and serves it with a dependency-free Node server, so the check is reproducible.
    Screenshots are stored in `shots/`.

## 0.2.0 additions

15. **Semantic validation lives in plain JS (`src/validate.js`), exposed as
    `validateGodotResource(state, options)` and `godotResourceLinter(options)`.** It reads the
    Lezer tree with helpers that decode strings and containers, and returns ordinary CodeMirror
    diagnostics. Checks cover parser errors, missing values, duplicate keys/attributes/ids,
    required and unknown section attributes, class existence, resource id resolution, node
    paths/parents/owners/connections/`editable`, constructors, `Object(...)` properties, and
    resource path/UID syntax. `checkUnusedResources`, `classes`, `resolveResource`,
    `maxDiagnostics` and `delay` are opt-in; the default pass is cheap enough to run after every
    edit.
16. **Constructor arities come from `VariantParser::parse_value`, not from the GDScript
    overload list.** The text parser accepts only the component forms written by the engine
    (`Vector2` exactly 2 numbers, `Color` exactly 4, `Transform3D` exactly 12), empty `RID()`,
    empty `Signal()`/`Callable()`, and arbitrary element counts for packed arrays. The first
    draft used GDScript's overloads (copy constructors, `Color(r, g, b)`), which reported valid
    engine files as invalid and invalid files as valid; it was replaced after reading
    `core/variant/variant_parser.cpp` 4.8-stable.
17. **Class metadata is generated from `doc/classes` and `modules/*/doc_classes`
    (`scripts/generate-classes.mjs`).** Scanning only `doc/classes` missed module classes;
    `GDScript` in particular is declared in `modules/gdscript/doc_classes`, so every embedded
    script resource was reported as an unknown type. The generator now reads the repository
    tree once and downloads the raw XML files, giving 1105 classes (427 `Resource`, 289 `Node`
    descendants). Only names and `inherits` are stored.
18. **Scope: the resource format only.** The package owns one grammar. `.gd` and
    `.gdshader`/`.gdshaderinc` are separate packages with their own grammars, so the early
    `godotScript()`/`godotShader()` `StreamLanguage` wrappers and the GDScript/shader token
    tables were removed. Keeping them here meant two ways to open a `.gd` file, one of which was
    a tokenizer instead of a grammar. Code inside a resource string (`script/source`, `code`) is
    now a plain `String`; highlighting it here would duplicate the other packages and contradict
    the one-language-per-package convention.
19. **String decorations use `Decoration.mark`, not a second language.** A `ViewPlugin` walks
    `String`/`StringName` nodes and marks `res://`/`user://` paths, `uid://` identifiers and
    escapes, because those are part of the resource format and no other package can see them.
    Escaped text is unescaped with an offset map first, so `\"` and `\n` do not shift ranges.
    The marks use stable `cm-godot-resource-path`, `cm-godot-uid` and `cm-godot-escape` classes
    that users can restyle; `godotResource({ decorations: false })` turns them off.
20. **Recovery for `key =` before `[section]`.** The external tokenizer emits a zero-width
    `EmptyValue` when `[` follows `=` and looks like a header, so the entry ends immediately and
    the header still parses. Unterminated strings now stop before a following header unless the
    key is a code container; truncated arrays still produce one error node but recover at the
    next header. Fixtures cover both cases.
21. **Binary headers are read, not parsed.** `.scn`/`.res` bodies are binary Variant streams, so
    the package detects `RSRC`/`RSCC`/`GDSC` and exposes engine/format/type/uid/flags metadata
    (plus the compression envelope) instead of pretending the file is editable text.
22. **The demo has a diagnostics panel.** `godotResource()` is mounted for every sample and
    `validateGodotResource` feeds a clickable problems list next to the editor, so the preview
    doubles as a manual smoke test.
23. **Strings keep literal newlines.** Godot saves rich-text values such as `text = "…"` across
    several lines, so the external string tokenizer consumes newlines instead of ending the
    token. Unterminated-string recovery only stops for engine section tags (`gd_scene`, `node`,
    `preset.N`, …); without that restriction, BBCode lines like `[font_size=24]` were mistaken
    for config headers and valid files produced dozens of false errors.
24. **Format 4 and instantiated scenes.** `FORMAT_VERSION` is 4 with `FORMAT_VERSION_COMPAT` 3 in
    current Godot, so `format=3` and `format=4` are accepted, newer formats are errors and older
    ones are warnings. A node without `type`/`instance` is how the engine represents overrides of
    nodes that come from an `instance`, and its parent/owner/connection/`editable` paths may name
    descendants that this file never declares; those checks now stop at an instanced ancestor
    instead of reporting false “does not exist” errors.

## Checklist

### A8 — before publishing

| Item | Result |
| --- | --- |
| `build:grammar` without unexplained ambiguity/conflict | Pass — generator reports no conflicts |
| `build` emits `dist/index.js`, `dist/index.cjs`, `dist/index.d.ts` | Pass |
| `npm test` 100% | Pass - 63 tests (23 fixtures + 7 language-support + 33 runtime) |
| Manual `EditorView` check with a light and a dark theme | Pass — see “Manual verification” |
| Real Godot files (B6), no unexpected `⚠` | Pass — 525 files, 0 diagnostics |
| Local error recovery | Pass — see recovery fixtures; one limitation documented |
| `npm pack --dry-run` only ships `dist/`, `README.md`, `LICENSE`, `package.json` | Pass |
| `README.md`, `LICENSE` (MIT, Fazel Studio), `CHANGELOG.md` with `## 0.1.0` | Pass |
| `npm publish --access public` | Not run (credentials are not available to this workspace) |

### B6 — real files parsed (0 error nodes each)

From `godot-demo-projects` and `godot-cpp` on GitHub:

| File | Size | Content |
| --- | --- | --- |
| `2d/particles/particles.tscn` | 487 KB | Large 2D scene |
| `3d/occlusion_culling_mesh_lod/node_3d.tscn` | 160 KB | 1044 nodes |
| `2d/role_playing_game/grid_movement/exploration.tscn` | 86 KB | 320 nodes |
| `2d/isometric/dungeon.tscn` | 63 KB | 193 nodes |
| `3d/decals/test.tscn` | 83 KB | 90 nodes |
| `gui/control_gallery/control_gallery.tscn` | 25 KB | 85 nodes, UI themes |
| `3d/platformer/stage/stage.tscn` | 58 KB | TileSet + meshes + sub-resources |
| `2d/dodge_the_creeps/{main,hud}.tscn` | 2.4 KB / 1.8 KB | Small scenes |
| `3d/physics_tests/assets/robot_head/godot3_robot_head_collision.tres` | 568 KB | Large `.tres` |
| `2d/particles/point_texture_emit.tres` | 336 KB | Gradient texture, packed arrays |
| `xr/openxr_passthrough/openxr_action_map.tres` | 86 KB | Object() values, dictionaries |
| `3d/platformer/default_bus_layout.tres`, `3d/truck_town/default_bus_layout.tres` | 82 B / 387 B | Small `.tres` |
| `3d/platformer/stage/tiles.tres` | 12 KB | TileSet |
| `2d/dodge_the_creeps/project.godot` | 5.4 KB | Input map with `Object(InputEvent…)` |
| `3d/platformer/project.godot` | 12 KB | Layers, rendering, audio |
| `godot-cpp/test/project/project.godot` | 602 B | Minimal project |
| `2d/dodge_the_creeps/icon.webp.import`, `godot-cpp/test/project/icon.png.import` | 919 B / 746 B | `.import` |
| `godot-cpp/test/project/my_test.gdextension` | 2.4 KB | `.gdextension` |

All of them parsed with zero `⚠` nodes and a tree covering the whole file. CRLF input is covered
by a unit test instead of a downloaded file.

A later sweep validated **all 525** `.tscn`/`.tres` files in `godot-demo-projects` (addons
excluded) with `validateGodotResource` and default options: 0 diagnostics. That sweep exposed
three real-world cases now covered by tests: literal newlines inside quoted rich-text values,
`format=4` headers written by newer Godot builds, and node overrides plus paths inside
instantiated scenes.

## Known limitations (also in README)

- The grammar is lenient by design so half-typed documents keep a useful tree. It accepts a few
  forms the engine does not write (e.g. `Array([1, 2])` without a type parameter); semantic
  checks cover the common engine rules but are not a full validator.
- Values such as `script/source` and `code` are plain strings here. Their languages are separate
  packages, so there is no tokenizing, bracket matching or structural editing inside them.
- Path existence is only checked when `resolveResource` is supplied; the linter never touches
  the filesystem.
- Binary `.scn`/`.res` support is header metadata only; bodies are not decoded.
- A truncated array or dictionary still reports a syntax error (the next section parses).
- The class snapshot follows Godot `master` (4.8 at the time of writing); regenerate it for a
  different engine version with `npm run generate:classes -- <ref>`.
- Bare property keys are ASCII; Godot always quotes keys with other characters, and quoted keys
  are supported.

## Manual verification

The `demo/` page mounts a real `EditorView` (with `godotResource()` from `dist/`, history, fold
gutter, bracket matching, line numbers, lint gutter) and was driven with the `agent-browser` CLI
against `http://127.0.0.1:4173/`. Screenshots in `shots/`:

| Screenshot | What it shows |
| --- | --- |
| `shots/light-player-tscn.png` | `.tscn` in the light theme: header attributes, `ExtResource`/`SubResource`, `Transform3D`, path marks, 0 problems |
| `shots/dark-player-tscn.png` | The same document in the dark theme |
| `shots/light-notes-tscn.png` | Multi-line `text = "…"` on a `RichTextLabel`: one `String` node across BBCode lines, a `res://` mark and escapes |
| `shots/dark-notes-tscn.png` | The same document with the dark decoration palette |
| `shots/light-project-godot.png` | `project.godot`: leading `;` comments, entries before the first section, multi-line dictionary with `Object(InputEventKey, ...)` |
| `shots/light-trail-tres.png` | `.tres`: typed array/dictionary, `inf`, `Color(...)`, flat `PackedVector2Array` |
| `shots/dark-trail-tres.png` | The same resource in the dark theme |
| `shots/dark-folded-sections.png` | "Fold all": every section folded from the end of its header line |
| `shots/light-broken-lint.png` | Broken scene: gutter markers, squiggles and the four diagnostics in the panel |
| `shots/dark-broken-lint.png` | The same diagnostics in the dark theme |
| `shots/mobile-broken-lint.png` | 375 px layout: stacked editor and problems panel |

Programmatic checks in the same session returned `0` parser error nodes for all five samples,
`0` diagnostics for the valid resource files, and exactly four for `broken.tscn`
(unknown node type, constructor arity, missing value, missing parent). Clicking a problem moved
the selection to its `from` offset.

Note: when toggling themes, the editor chrome is styled through CSS variables on the page rather
than two `EditorView.theme` extensions. Two competing theme extensions left the light theme's
`.cm-editor` background rule winning over the dark one (text turned light on a white background),
so the demo keeps one theme and swaps the `HighlightStyle` and `EditorView.darkTheme` through
compartments.
