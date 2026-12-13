import { EditorState } from "@codemirror/state"
import { syntaxTree } from "@codemirror/language"
import {
  describeGodotBinary,
  godotResource,
  godotResourceLanguage,
  isBinaryGodotResource,
  readGodotBinaryHeader,
  validateGodotResource,
} from "../dist/index.js"
import { resourcePathProblem, unescapeGodotString } from "../src/string-utils.js"

// ---------------------------------------------------------------------------
// Semantic validation

const diagnose = (doc, options) =>
  validateGodotResource(EditorState.create({ doc, extensions: [godotResourceLanguage] }), options)
const bySeverity = (list, severity) => list.filter((d) => d.severity === severity)
const messages = (list) => list.map((d) => d.message).join(" | ")
const expectMessage = (list, pattern, label) => {
  if (!list.some((d) => pattern.test(d.message)))
    throw new Error(`${label || pattern}: no diagnostic matched ${pattern}, got: ${messages(list) || "(none)"}`)
}

describe("semantic validation", () => {
  it("accepts a valid scene without diagnostics", () => {
    const doc = `[gd_scene load_steps=3 format=3 uid="uid://b1yqk3m2x0d8u"]

[ext_resource type="Script" path="res://player.gd" id="1_player"]

[sub_resource type="CapsuleShape3D" id="Capsule_1"]
radius = 0.4

[node name="Player" type="CharacterBody3D"]
script = ExtResource("1_player")

[node name="Collision" type="CollisionShape3D" parent="."]
shape = SubResource("Capsule_1")

[connection signal="ready" from="." to="." method="_on_ready" flags=3 binds=[0, true]]
`
    const diagnostics = diagnose(doc)
    if (diagnostics.length) throw new Error("unexpected diagnostics: " + messages(diagnostics))
  })

  it("allows the same id in the ext and sub namespaces and flags real duplicates", () => {
    const doc = `[ext_resource type="Script" path="res://a.gd" id="1"]
[ext_resource type="Script" path="res://b.gd" id="2"]

[sub_resource type="Curve" id="1"]
_data = []

[sub_resource type="Curve" id="2"]
_data = []
`
    const diagnostics = diagnose(doc)
    if (diagnostics.some((d) => /Duplicate resource id/.test(d.message)))
      throw new Error("ext and sub ids may share a spelling: " + messages(diagnostics))
    if (diagnostics.some((d) => /is not declared/.test(d.message)))
      throw new Error("ids should resolve in their own namespace: " + messages(diagnostics))

    const duplicates = diagnose(`[sub_resource type="Curve" id="x"]
_data = []

[sub_resource type="Curve" id="x"]
_data = []
`)
    expectMessage(duplicates, /Duplicate resource id 'x'/)
  })

  it("validates long documents against the full tree", () => {
    const lines = ['[node name="Root" type="Node2D"]']
    for (let i = 0; i < 600; i++) lines.push(`value_${i} = Vector3(1, 2, 3)`)
    const diagnostics = diagnose(lines.join("\n") + "\n")
    if (diagnostics.length) throw new Error("long valid document reported problems: " + messages(diagnostics))
  })

  it("allows node attributes added by newer Godot versions", () => {
    const doc = `[node name="Root" type="Node2D" unique_id=7]
node_paths=PackedStringArray("target")

[node name="Child" type="Node" parent="." parent_id_path=PackedStringArray("Root") owner="." owner_uid_path=PackedStringArray("Root")]
`
    const warnings = bySeverity(diagnose(doc), "warning")
    if (warnings.some((d) => /Unknown attribute/.test(d.message)))
      throw new Error("valid node attributes were rejected: " + messages(warnings))
  })

  it("reports undeclared resource ids", () => {
    const doc = `[gd_scene format=3]

[node name="Player" type="Node3D"]
script = ExtResource("9_missing")
shape = SubResource("7_shape")
`
    const errors = bySeverity(diagnose(doc), "error")
    expectMessage(errors, /ExtResource '9_missing' is not declared/)
    expectMessage(errors, /SubResource '7_shape' is not declared/)
  })

  it("reports unknown node and resource types", () => {
    const doc = `[gd_resource type="NotAResource" format=3]

[sub_resource type="AlsoNotAResource" id="x"]

[node name="Player" type="NotANode"]
`
    const warnings = bySeverity(diagnose(doc), "warning")
    expectMessage(warnings, /\[gd_resource\]|Resource type 'NotAResource' is not a known Resource class/)
    expectMessage(warnings, /Resource type 'AlsoNotAResource' is not a known Resource class/)
    expectMessage(warnings, /Node type 'NotANode' is not a known Node class/)
  })

  it("reports missing required attributes", () => {
    const doc = `[gd_scene format=3]

[node name="Root"]
`
    const errors = bySeverity(diagnose(doc), "error")
    expectMessage(errors, /\[node\] needs a type or an instance/)
  })

  it("accepts instantiated node overrides without a type", () => {
    const doc = `[gd_scene format=4]

[ext_resource type="PackedScene" path="res://player.tscn" id="1"]

[node name="Root" type="Node"]

[node name="Player" parent="." instance=ExtResource("1")]

[node name="StateMachine" parent="Player"]
start_state = NodePath("Idle")
`
    const diagnostics = diagnose(doc)
    if (diagnostics.length) throw new Error("unexpected diagnostics: " + messages(diagnostics))
  })

  it("accepts overrides and paths inside instanced scenes", () => {
    const doc = `[gd_scene format=3]

[ext_resource type="PackedScene" path="res://menu.tscn" id="1"]

[node name="Menu" instance=ExtResource("1")]

[node name="Button" type="Button" parent="ColorRect/VBox" index="0"]

[editable path="ColorRect"]

[connection signal="pressed" from="ColorRect/VBox/Button" to="." method="_on_pressed"]
`
    const diagnostics = diagnose(doc)
    if (diagnostics.length) throw new Error("unexpected diagnostics: " + messages(diagnostics))
  })

  it("accepts multi-line strings that contain bracketed text", () => {
    const doc = `[gd_scene format=3]

[node name="Root" type="RichTextLabel"]

text = "Line one
[font_size=24]
[color=#fff]Que fin 1/3 0[/color][/font_size]"
`
    const diagnostics = diagnose(doc)
    if (diagnostics.length) throw new Error("unexpected diagnostics: " + messages(diagnostics))
  })

  it("accepts format 3 and 4 headers and rejects newer formats", () => {
    const scene = (format) => `[gd_scene format=${format}]\n\n[node name="Root" type="Node"]\n`
    for (const format of [3, 4]) {
      const diagnostics = diagnose(scene(format))
      if (diagnostics.length) throw new Error(`format ${format}: ` + messages(diagnostics))
    }
    expectMessage(bySeverity(diagnose(scene(5)), "error"), /newer than Godot supports/)
  })

  it("reports entries without a value", () => {
    const doc = `[gd_scene format=3]

[node name="Root" type="Node2D"]
speed =
`
    const errors = bySeverity(diagnose(doc), "error")
    expectMessage(errors, /Property 'speed' has no value/)
  })

  it("reports duplicate node paths and multiple roots", () => {
    const doc = `[node name="Root" type="Node"]

[node name="Child" type="Node" parent="."]

[node name="Child" type="Node" parent="."]

[node name="Second Root" type="Node"]
`
    const errors = bySeverity(diagnose(doc), "error")
    expectMessage(errors, /Duplicate node path 'Child'/)
    expectMessage(errors, /A scene can only have one root node/)
  })

  it("reports connections and owners that point at missing nodes", () => {
    const doc = `[node name="Root" type="Node"]

[node name="Child" type="Node" parent="." owner="MissingOwner"]
position = Vector2(0, 0)

[connection signal="pressed" from="Ghost" to="Child" method="_on_pressed"]

[editable path="MissingEditable"]
`
    const diagnostics = diagnose(doc)
    expectMessage(diagnostics, /Connection from node 'Ghost' does not exist/)
    expectMessage(diagnostics, /Owner node 'MissingOwner' does not exist/)
    expectMessage(diagnostics, /Editable node 'MissingEditable' does not exist/)
  })

  it("checks constructor arity against the engine's constructors", () => {
    const doc = `[resource]
ok_vector = Vector2(1, 2)
ok_color = Color(1, 0, 0, 1)
ok_packed = PackedVector2Array(0, 0, 1, 1)
bad = Vector3(1, 2)
`
    const errors = bySeverity(diagnose(doc), "error")
    expectMessage(errors, /Vector3 expects 3 arguments, got 2/)
    if (errors.length !== 1) throw new Error("only the bad constructor should fail, got: " + messages(errors))
  })

  it("checks constructor argument types", () => {
    const doc = `[resource]
color = Color("red", 0, 0, 0)
path = NodePath(12)
packed = PackedVector2Array("a")
fine = Color(1, 0, 0, 1)
`
    const warnings = bySeverity(diagnose(doc), "warning")
    expectMessage(warnings, /Color expects numeric arguments/)
    expectMessage(warnings, /NodePath expects a string argument/)
    expectMessage(warnings, /PackedVector2Array expects numeric arguments/)
  })

  it("checks Object classes and object properties", () => {
    const doc = `[resource]
events = [Object(InputEventKeyy, "device": 0, "device": 1)]
config = Object(InputEventKey, "script": 2)
fine = Object(InputEventKey, "device": 0)
`
    const diagnostics = diagnose(doc)
    expectMessage(diagnostics, /Object class 'InputEventKeyy' is not a known Godot class/)
    expectMessage(diagnostics, /Duplicate object property 'device'/)
    expectMessage(diagnostics, /script property should be a resource reference or null/)
  })

  it("checks resource path syntax", () => {
    const doc = `[ext_resource type="Script" path="res://bad\\\\path.gd" id="1"]
[ext_resource type="Script" path="res://a//b.gd" id="2"]
[ext_resource type="Script" path="res://../escape.gd" id="3"]
[ext_resource type="Script" path="res://good.gd" id="4"]
`
    const warnings = bySeverity(diagnose(doc), "warning")
    expectMessage(warnings, /Resource paths use forward slashes/)
    expectMessage(warnings, /Resource path contains an empty segment/)
    expectMessage(warnings, /Resource path escapes its root/)
    if (warnings.length !== 3) throw new Error("good path should not warn, got: " + messages(warnings))
  })

  it("accepts quoted and bare instance indices", () => {
    const doc = `[node name="Root" type="Node"]

[node name="A" parent="." instance=ExtResource("1_x") index="0"]

[node name="B" parent="." instance=ExtResource("1_x") index=1]

[node name="C" parent="." instance=ExtResource("1_x") index="oops"]
`
    const warnings = bySeverity(diagnose(doc, { classes: ["PackedScene"] }), "warning")
    expectMessage(warnings, /index must be a non-negative integer/)
    if (warnings.length !== 1) throw new Error("only the bad index should warn, got: " + messages(warnings))
  })

  it("can report unused resource ids", () => {
    const doc = `[ext_resource type="Script" path="res://a.gd" id="1_a"]
[ext_resource type="Script" path="res://b.gd" id="2_b"]

[resource]
a = ExtResource("1_a")
`
    const quiet = diagnose(doc)
    if (quiet.some((d) => /never referenced/.test(d.message))) throw new Error("unused check should be opt-in")
    const diagnostics = diagnose(doc, { checkUnusedResources: true })
    expectMessage(diagnostics, /Resource id '2_b' is never referenced/)
  })

  it("honours custom classes, resolveResource and maxDiagnostics", () => {
    const doc = `[ext_resource type="Script" path="res://missing.gd" id="1_x"]

[node name="Root" type="MyStudioNode"]
script = ExtResource("1_x")
`
    const strict = bySeverity(diagnose(doc), "warning")
    expectMessage(strict, /not a known Node class/)
    const relaxed = diagnose(doc, { classes: ["MyStudioNode"] })
    if (relaxed.some((d) => /not a known Node class/.test(d.message)))
      throw new Error("custom class should be accepted")

    const resolved = diagnose(doc, {
      classes: ["MyStudioNode"],
      resolveResource: (path) => (path === "res://missing.gd" ? "Missing script" : null),
    })
    expectMessage(resolved, /Missing script/)

    const limited = diagnose(`[resource]\n${"a = Vector3(1, 2)\n".repeat(10)}`, { maxDiagnostics: 3 })
    if (limited.length !== 3) throw new Error("maxDiagnostics should cap the list, got " + limited.length)
  })

  it("warns about legacy formats and attaches a source", () => {
    const diagnostics = diagnose(`[gd_scene format=2]\n\n[node name="Root" type="Node"]\n`)
    expectMessage(diagnostics, /Godot 4 writes format=3/)
    for (const diagnostic of diagnostics) {
      if (diagnostic.source !== "godot-resource") throw new Error("diagnostics should carry a source")
      if (!(diagnostic.from >= 0 && diagnostic.to > diagnostic.from)) throw new Error("bad diagnostic range")
    }
  })
})

// ---------------------------------------------------------------------------
// Resource strings and decorations

function findStringNode(state) {
  const tree = syntaxTree(state)
  let found = null
  tree.iterate({
    enter(ref) {
      if (!found && (ref.name === "String" || ref.name === "StringName")) found = ref.node
    },
  })
  return found
}

describe("resource decorations", () => {
  it("keeps multi-line string values as plain strings", () => {
    const doc = `[resource]
text = "Line one
[font_size=24]
Arabic: مرحبا 1/3 0[/font_size]"
`
    const state = EditorState.create({ doc, extensions: [godotResourceLanguage] })
    const node = findStringNode(state)
    if (!node) throw new Error("expected a String node")
    if (state.doc.sliceString(node.from, node.to) !== doc.slice(doc.indexOf('"'), doc.lastIndexOf('"') + 1))
      throw new Error("the whole multi-line value should be one String node")
    const tree = syntaxTree(state)
    const foreign = []
    tree.iterate({
      enter(ref) {
        if (ref.name === "keyword" || ref.name === "Function") foreign.push(ref.name)
      },
    })
    if (foreign.length) throw new Error("strings must not produce foreign language nodes: " + foreign.join(", "))
  })

  it("unescapes strings and keeps an offset map", () => {
    const { text, map } = unescapeGodotString("a\\nb\\\\c\\u0041", 10)
    if (text !== "a\nb\\cA") throw new Error("unexpected unescape result: " + JSON.stringify(text))
    if (map.length !== text.length) throw new Error("map should cover every output unit")
    if (map[0][0] !== 10 || map[0][1] !== 11) throw new Error("first character should map to raw offset 10")
    if (map[1][0] !== 11 || map[1][1] !== 13) throw new Error("escape should map to both raw characters")
  })

  it("validates resource paths and uids", () => {
    const cases = [
      ["res://player.gd", null],
      ["res://a/b/c.tres", null],
      ["user://save.dat", null],
      ["uid://b1yqk3m2x0d8u", null],
      ["res://", /empty/],
      ["res://a\\\\b.gd", /forward slashes/],
      ["res://a//b.gd", /empty segment/],
      ["res://../x.gd", /escapes/],
      ["uid://NOT-UPPER", /lowercase/],
    ]
    for (const [value, expected] of cases) {
      const problem = resourcePathProblem(value)
      if (expected === null && problem) throw new Error(`${value} should be valid, got: ${problem}`)
      if (expected && !expected.test(problem || "")) throw new Error(`${value} should report ${expected}, got: ${problem}`)
    }
  })
})

// ---------------------------------------------------------------------------
// Binary resource headers

function rsrcHeader(type = "Node", uid = 12345n, flags = 3, scriptClass = null) {
  const typeBytes = [...new TextEncoder().encode(type), 0]
  const classBytes = scriptClass ? [...new TextEncoder().encode(scriptClass), 0] : null
  const bytes = new Uint8Array(24 + 4 + typeBytes.length + 8 + 4 + 8 + (classBytes ? 4 + classBytes.length : 0))
  bytes.set([0x52, 0x53, 0x52, 0x43]) // RSRC
  const view = new DataView(bytes.buffer)
  view.setUint32(4, 0, true) // little-endian
  view.setUint32(8, 0, true) // real is 32-bit
  view.setUint32(12, 4, true) // major
  view.setUint32(16, 8, true) // minor
  view.setUint32(20, 3, true) // format
  let offset = 24
  view.setUint32(offset, typeBytes.length, true)
  offset += 4
  bytes.set(typeBytes, offset)
  offset += typeBytes.length
  view.setBigUint64(offset, 0n, true) // import metadata offset
  offset += 8
  view.setUint32(offset, flags, true)
  offset += 4
  view.setBigUint64(offset, uid, true)
  offset += 8
  if (classBytes) {
    view.setUint32(offset, classBytes.length, true)
    offset += 4
    bytes.set(classBytes, offset)
  }
  return bytes
}

describe("binary resources", () => {
  it("rejects text and unrelated bytes", () => {
    const text = new TextEncoder().encode('[gd_scene format=3]\n')
    if (isBinaryGodotResource(text)) throw new Error("text should not be binary")
    if (readGodotBinaryHeader(text) !== null) throw new Error("text header should be null")
    if (describeGodotBinary(text) !== "Not a Godot binary resource") throw new Error("unexpected description")
    if (isBinaryGodotResource(new Uint8Array([0x52, 0x53]))) throw new Error("short input should not be binary")
  })

  it("reads an RSRC header", () => {
    const bytes = rsrcHeader()
    if (!isBinaryGodotResource(bytes)) throw new Error("RSRC should be detected")
    const header = readGodotBinaryHeader(bytes)
    if (!header || header.magic !== "RSRC" || header.compressed) throw new Error("bad RSRC header")
    if (header.engine.major !== 4 || header.engine.minor !== 8) throw new Error("engine version not read")
    if (header.formatVersion !== 3) throw new Error("format version not read")
    if (header.type !== "Node") throw new Error("resource type not read: " + header.type)
    if (!header.flags.uids || !header.flags.namedSceneIds) throw new Error("flags not decoded")
    if (header.uid !== 12345) throw new Error("uid not read")
    const description = describeGodotBinary(bytes)
    if (!/Node\s+[—-]\s+Godot 4\.8 binary resource, format 3, little-endian/.test(description))
      throw new Error("unexpected description: " + description)
  })

  it("omits the uid when the flag is not set and reads script classes", () => {
    const plain = readGodotBinaryHeader(rsrcHeader("Node", 0n, 0))
    if (!plain || "uid" in plain) throw new Error("uid should be omitted without the UID flag")
    if (plain.flags.uids) throw new Error("UID flag should be false")

    const scripted = readGodotBinaryHeader(rsrcHeader("Node", 7n, 8 | 2, "Player"))
    if (scripted.uid !== 7) throw new Error("uid should be read when flagged")
    if (scripted.scriptClass !== "Player" || !scripted.flags.hasScriptClass)
      throw new Error("script class should be read when flagged")
  })

  it("reads the RSCC envelope without decompressing", () => {
    const bytes = new Uint8Array(16)
    bytes.set([0x52, 0x53, 0x43, 0x43]) // RSCC
    const view = new DataView(bytes.buffer)
    view.setUint32(4, 2, true)
    view.setUint32(8, 65536, true)
    view.setUint32(12, 999, true)
    const header = readGodotBinaryHeader(bytes)
    if (!header?.compressed || header.compressionMode !== 2 || header.blockSize !== 65536)
      throw new Error("compression envelope not read")
    if (!/999 bytes uncompressed/.test(describeGodotBinary(bytes))) throw new Error("bad compressed description")
  })

  it("marks truncated headers", () => {
    const bytes = new Uint8Array(8)
    bytes.set([0x47, 0x44, 0x53, 0x43]) // GDSC
    const header = readGodotBinaryHeader(bytes)
    if (!header?.truncated || header.magic !== "GDSC") throw new Error("truncated GDSC should be reported")
    if (!/Truncated/.test(describeGodotBinary(bytes))) throw new Error("bad truncated description")
  })
})

// ---------------------------------------------------------------------------
// Package scope and factory options

describe("resource package scope", () => {
  it("does not export whole-file GDScript or shader languages", async () => {
    const api = await import("../dist/index.js")
    for (const name of ["godotScript", "godotScriptLanguage", "godotShader", "godotShaderLanguage"])
      if (name in api) throw new Error(`${name} belongs to its own package, not the resource package`)
  })

  it("ships no GDScript or shader modules at all", async () => {    // The token tables were deleted with the whole-file languages; importing
    // them must fail instead of silently coming back.
    for (const specifier of ["../src/gdscript.js", "../src/godot-shader.js", "../src/embedded.js"]) {
      let loaded = true
      try {
        await import(specifier)
      } catch {
        loaded = false
      }
      if (loaded) throw new Error(`${specifier} should not exist in the resource package`)
    }
  })

  it("wires options into the resource LanguageSupport", () => {
    const resource = godotResource()
    if (resource.language !== godotResourceLanguage) throw new Error("godotResource should use the resource language")
    const bare = godotResource({ decorations: false, lint: false })
    if (bare.language !== godotResourceLanguage) throw new Error("options should not change the language")
    if (bare.support.length >= resource.support.length) throw new Error("disabling features should shrink the support")
  })
})
