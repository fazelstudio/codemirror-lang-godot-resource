import { linter } from "@codemirror/lint"
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language"
import {
  GODOT_BUILTIN_TYPES,
  GODOT_CLASSES,
  GODOT_CONSTRUCTOR_ARITY,
  GODOT_NODE_CLASSES,
  GODOT_RESOURCE_CLASSES,
  isGodotNodeClass,
  isGodotObjectClass,
  isGodotResourceClass,
} from "./godot-classes.js"
import {
  RESOURCE_PATH_RE,
  UID_RE,
  decodeGodotStringToken,
  resourcePathProblem,
} from "./string-utils.js"

const NODE_NAME_FORBIDDEN = /[.:@/"]/

const SECTION_ATTRS = {
  gd_scene: new Set(["load_steps", "format", "uid", "script_class"]),
  gd_resource: new Set(["type", "load_steps", "format", "uid", "script_class"]),
  ext_resource: new Set(["type", "path", "uid", "id"]),
  sub_resource: new Set(["type", "id"]),
  node: new Set([
    "name",
    "type",
    "parent",
    "parent_id_path",
    "owner",
    "owner_uid_path",
    "instance",
    "instance_placeholder",
    "index",
    "unique_id",
    "node_paths",
    "groups",
  ]),
  connection: new Set(["signal", "from", "to", "method", "flags", "binds", "unbinds"]),
  editable: new Set(["path"]),
  resource: new Set(),
}

const SECTION_REQUIRED = {
  gd_resource: ["type"],
  ext_resource: ["type", "id"],
  sub_resource: ["type", "id"],
  node: ["name"],
  connection: ["signal", "from", "to", "method"],
  editable: ["path"],
}

const CONSTRUCTOR_EXPECTATIONS = {
  NodePath: "string",
  StringName: "string",
  RID: "number",
  Color: "number",
  Plane: "number",
  AABB: "number",
  Vector2: "number",
  Vector2i: "number",
  Vector3: "number",
  Vector3i: "number",
  Vector4: "number",
  Vector4i: "number",
  Rect2: "number",
  Rect2i: "number",
  Transform2D: "number",
  Transform3D: "number",
  Projection: "number",
  Basis: "number",
  Quaternion: "number",
  PackedInt32Array: "number",
  PackedInt64Array: "number",
  PackedFloat32Array: "number",
  PackedFloat64Array: "number",
  PackedStringArray: "string",
  PackedByteArray: "stringOrNumber",
  PackedVector2Array: "number",
  PackedVector3Array: "number",
  PackedVector4Array: "number",
  PackedColorArray: "number",
}

function nodeText(state, node) {
  return node ? state.sliceDoc(node.from, node.to) : ""
}

function readKey(state, node) {
  if (!node) return ""
  const string = node.getChild("String")
  if (string) return decodeGodotStringToken(nodeText(state, string))
  return nodeText(state, node)
}

function readValue(state, valueNode) {
  if (!valueNode) return { kind: "missing", node: null, text: "" }
  const child = valueNode.firstChild
  if (!child) return { kind: "missing", node: valueNode, text: "" }
  const text = nodeText(state, child)
  switch (child.name) {
    case "String":
      return { kind: "string", value: decodeGodotStringToken(text), node: child, text }
    case "StringName":
      return { kind: "string", name: "StringName", value: decodeGodotStringToken(text), node: child, text }
    case "Number":
      return { kind: "number", value: Number(text.replace(/_/g, "")), node: child, text }
    case "Atom":
      return { kind: "atom", value: text, node: child, text }
    case "True":
      return { kind: "bool", value: true, node: child, text }
    case "False":
      return { kind: "bool", value: false, node: child, text }
    case "Null":
      return { kind: "null", value: null, node: child, text }
    case "ColorLiteral":
      return { kind: "color", value: text, node: child, text }
    case "EmptyValue":
      return { kind: "empty", node: child, text }
    case "ExtResource": {
      const idNode = child.getChild("String")
      return { kind: "ext_resource", id: decodeGodotStringToken(nodeText(state, idNode)), node: child, idNode }
    }
    case "SubResource": {
      const idNode = child.getChild("String")
      return { kind: "sub_resource", id: decodeGodotStringToken(nodeText(state, idNode)), node: child, idNode }
    }
    case "ResourceRef": {
      const strings = child.getChildren("String")
      const values = strings.map((n) => decodeGodotStringToken(nodeText(state, n)))
      const uid = values.find((v) => v.startsWith("uid://")) || null
      const path = values.find((v) => !v.startsWith("uid://")) || null
      return { kind: "resource_ref", uid, path, node: child, values }
    }
    case "Array":
      return {
        kind: "array",
        node: child,
        items: child.getChildren("Value").map((v) => readValue(state, v)),
      }
    case "TypedArray": {
      const typeRef = child.getChild("TypeRef")
      const array = child.getChild("Array")
      return {
        kind: "array",
        node: child,
        type: readTypeRef(state, typeRef),
        items: array ? array.getChildren("Value").map((v) => readValue(state, v)) : [],
      }
    }
    case "Dictionary": {
      const entries = child.getChildren("DictEntry").map((entry) => {
        const values = entry.getChildren("Value")
        return { key: readValue(state, values[0]), value: readValue(state, values[1]), node: entry }
      })
      return { kind: "dictionary", node: child, entries }
    }
    case "TypedDictionary": {
      const refs = child.getChildren("TypeRef")
      const dict = child.getChild("Dictionary")
      const entries = dict
        ? dict.getChildren("DictEntry").map((entry) => {
            const values = entry.getChildren("Value")
            return { key: readValue(state, values[0]), value: readValue(state, values[1]), node: entry }
          })
        : []
      return {
        kind: "dictionary",
        node: child,
        keyType: readTypeRef(state, refs[0]),
        valueType: readTypeRef(state, refs[1]),
        entries,
      }
    }
    case "Constructor": {
      const typeName = child.getChild("TypeName")
      return {
        kind: "constructor",
        node: child,
        name: nodeText(state, typeName),
        typeName,
        args: child.getChildren("Value").map((v) => readValue(state, v)),
      }
    }
    case "ObjectValue": {
      const typeName = child.getChild("TypeName")
      const properties = child.getChildren("ObjectProperty").map((property) => {
        const keyNode = property.getChild("String")
        const valueNode = property.getChild("Value")
        return {
          key: decodeGodotStringToken(nodeText(state, keyNode)),
          keyNode,
          value: readValue(state, valueNode),
          node: property,
        }
      })
      return {
        kind: "object",
        node: child,
        name: nodeText(state, typeName),
        typeName,
        properties,
      }
    }
    default:
      return { kind: "unknown", node: child, text }
  }
}

function readTypeRef(state, node) {
  if (!node) return null
  const child = node.firstChild
  if (!child) return null
  if (child.name === "TypeName") return { kind: "type", name: nodeText(state, child), node: child }
  if (child.name === "ExtResource") {
    const idNode = child.getChild("String")
    return { kind: "ext_resource", id: decodeGodotStringToken(nodeText(state, idNode)), node: child }
  }
  if (child.name === "SubResource") {
    const idNode = child.getChild("String")
    return { kind: "sub_resource", id: decodeGodotStringToken(nodeText(state, idNode)), node: child }
  }
  if (child.name === "ResourceRef") {
    return { kind: "resource_ref", node: child, values: child.getChildren("String").map((n) => decodeGodotStringToken(nodeText(state, n))) }
  }
  return { kind: "unknown", node: child, text: nodeText(state, child) }
}

function readSection(state, block) {
  const header = block.getChild("Section")
  if (!header) return null
  const tagNode = header.getChild("SectionTag")
  const tag = nodeText(state, tagNode)
  const attrs = header.getChildren("Attribute").map((attribute) => {
    const keyNode = attribute.getChild("AttributeKey")
    return {
      key: nodeText(state, keyNode),
      keyNode,
      value: readValue(state, attribute.getChild("Value")),
      node: attribute,
    }
  })
  const entries = block.getChildren("Entry").map((entry) => {
    const keyNode = entry.getChild("EntryKey")
    return {
      key: readKey(state, keyNode),
      keyNode,
      value: readValue(state, entry.getChild("Value")),
      node: entry,
    }
  })
  return { block, header, tagNode, tag, attrs, entries }
}

function attrMap(section) {
  const map = new Map()
  for (const attr of section.attrs) if (!map.has(attr.key)) map.set(attr.key, attr)
  return map
}

export function validateGodotResource(state, options = {}) {
  const diagnostics = []
  const max = options.maxDiagnostics ?? 200
  const docLength = state.doc.length
  const extraClasses = new Set(options.classes || [])
  const classExists = (name) => GODOT_CLASSES.has(name) || extraClasses.has(name)
  const nodeClass = (name) => isGodotNodeClass(name) || extraClasses.has(name)
  const resourceClass = (name) => isGodotResourceClass(name) || extraClasses.has(name)
  const objectClass = (name) => isGodotObjectClass(name) || extraClasses.has(name)
  function add(from, to, severity, message) {
    if (diagnostics.length >= max) return
    from = Math.max(0, Math.min(from, docLength))
    to = Math.max(from, Math.min(to, docLength))
    if (to === from) to = Math.min(from + 1, docLength)
    diagnostics.push({ from, to, severity, message, source: "godot-resource" })
  }

  function addNode(node, severity, message) {
    if (node) add(node.from, node.to, severity, message)
  }

  function checkPath(value, node, label) {
    if (!value) return
    const problem = resourcePathProblem(value)
    if (problem) addNode(node, "warning", `${label || "Resource path"}: ${problem}`)
    if (typeof options.resolveResource === "function" && /^(?:res|user):\/\//.test(value)) {
      const result = options.resolveResource(value, { kind: "path", node })
      if (typeof result === "string") addNode(node, "error", result)
      else if (result === false) addNode(node, "error", `Resource not found: ${value}`)
    }
  }

  function checkStringPaths(value, node) {
    if (typeof value !== "string") return
    for (const match of value.matchAll(RESOURCE_PATH_RE)) checkPath(match[0], node, "Resource path")
    for (const match of value.matchAll(UID_RE)) checkPath(match[0], node, "UID")
  }

  function checkTypeRef(ref, label) {
    if (!ref) return
    if (ref.kind === "type") {
      if (!classExists(ref.name) && !GODOT_BUILTIN_TYPES.has(ref.name))
        addNode(ref.node, "warning", `${label || "Type"} '${ref.name}' is not a known Godot type`)
    } else if (ref.kind === "ext_resource" || ref.kind === "sub_resource") {
      references.push(ref)
    } else if (ref.kind === "resource_ref") {
      for (const value of ref.values) checkStringPaths(value, ref.node)
    }
  }

  function checkConstructor(value) {
    const arity = GODOT_CONSTRUCTOR_ARITY[value.name]
    if (Array.isArray(arity)) {
      if (!arity.includes(value.args.length)) {
        const counts = arity.length === 1
          ? String(arity[0])
          : arity.slice(0, -1).join(", ") + " or " + arity[arity.length - 1]
        const noun = arity.length === 1 && arity[0] === 1 ? "argument" : "arguments"
        addNode(value.node, "error", `${value.name} expects ${counts} ${noun}, got ${value.args.length}`)
      }
    } else if (arity !== "any" && !GODOT_BUILTIN_TYPES.has(value.name) && !classExists(value.name)) {
      addNode(value.typeName || value.node, "warning", `Unknown constructor '${value.name}'`)
    }

    const expected = CONSTRUCTOR_EXPECTATIONS[value.name]
    if (expected) {
      for (const arg of value.args) {
        if (expected === "number" && arg.kind !== "number" && arg.kind !== "atom")
          addNode(arg.node, "warning", `${value.name} expects numeric arguments`)
        else if (expected === "string" && arg.kind !== "string")
          addNode(arg.node, "warning", `${value.name} expects a string argument`)
        else if (expected === "stringOrNumber" && arg.kind !== "string" && arg.kind !== "number" && arg.kind !== "atom")
          addNode(arg.node, "warning", `${value.name} expects strings or numbers`)
      }
    }

    for (const arg of value.args) checkValue(arg)
  }

  const references = []

  function checkValue(value) {
    if (!value) return
    switch (value.kind) {
      case "string":
        checkStringPaths(value.value, value.node)
        break
      case "ext_resource":
      case "sub_resource":
        references.push(value)
        break
      case "resource_ref":
        for (const path of value.values) checkStringPaths(path, value.node)
        break
      case "array":
        checkTypeRef(value.type, "Array element type")
        for (const item of value.items) checkValue(item)
        break
      case "dictionary":
        checkTypeRef(value.keyType, "Dictionary key type")
        checkTypeRef(value.valueType, "Dictionary value type")
        for (const entry of value.entries) {
          checkValue(entry.key)
          checkValue(entry.value)
        }
        break
      case "constructor":
        checkConstructor(value)
        break
      case "object": {
        if (!objectClass(value.name)) addNode(value.typeName || value.node, "warning", `Object class '${value.name}' is not a known Godot class`)
        const seen = new Set()
        for (const property of value.properties) {
          if (seen.has(property.key)) addNode(property.keyNode, "warning", `Duplicate object property '${property.key}'`)
          seen.add(property.key)
          if (property.key === "script" && !["null", "ext_resource", "sub_resource"].includes(property.value.kind))
            addNode(property.value.node, "warning", "The script property should be a resource reference or null")
          checkValue(property.value)
        }
        break
      }
    }
  }

  function checkEntries(entries, sectionTag) {
    const seen = new Set()
    for (const entry of entries) {
      if (!entry.key) addNode(entry.keyNode || entry.node, "error", "Property key is empty")
      else if (seen.has(entry.key)) addNode(entry.keyNode, "warning", `Duplicate property '${entry.key}'`)
      seen.add(entry.key)
      if (entry.value.kind === "missing" || entry.value.kind === "empty")
        addNode(entry.node, "error", `Property '${entry.key || "?"}' has no value`)
      checkValue(entry.value)
    }
  }

  // `syntaxTree` on a large document only returns the first fragment, with a
  // zero-width error node at the frontier. Force a full parse (bounded) before
  // trusting the tree for cross-section checks.
  const ensured = ensureSyntaxTree(state, docLength, options.parseTimeout ?? 2000)
  const tree = ensured && ensured.length >= docLength ? ensured : syntaxTree(state)
  const complete = tree.length >= docLength

  if (!complete) {
    const partial = tree.cursor()
    do {
      if (partial.type.isError && partial.from < tree.length)
        add(partial.from, partial.to, "error", "Unexpected syntax")
    } while (partial.next())
    add(0, Math.min(1, docLength), "info", "Document is too large to validate completely; increase parseTimeout")
    diagnostics.sort((a, b) => a.from - b.from || a.to - b.to)
    return diagnostics
  }

  const top = tree.topNode
  const fileNode = top.getChild("File") || top
  const preamble = fileNode.getChild("Preamble")
  if (preamble) {
    const preambleEntries = preamble.getChildren("Entry").map((entry) => {
      const keyNode = entry.getChild("EntryKey")
      return {
        key: readKey(state, keyNode),
        keyNode,
        value: readValue(state, entry.getChild("Value")),
        node: entry,
      }
    })
    checkEntries(preambleEntries, "preamble")
  }

  const sections = fileNode.getChildren("SectionBlock").map((block) => readSection(state, block)).filter(Boolean)
  // Godot keeps separate namespaces for external and internal resources, so
  // `ExtResource("1")` and `SubResource("1")` may coexist in one file.
  const extIds = new Map()
  const subIds = new Map()

  for (const section of sections) {
    const tag = section.tag
    const attrs = attrMap(section)
    const allowed = SECTION_ATTRS[tag]
    if (allowed) {
      const seen = new Set()
      for (const attr of section.attrs) {
        if (seen.has(attr.key)) addNode(attr.keyNode, "warning", `Duplicate attribute '${attr.key}'`)
        seen.add(attr.key)
        if (!allowed.has(attr.key)) addNode(attr.keyNode, "warning", `Unknown attribute '${attr.key}' on [${tag}]`)
      }
    }
    for (const required of SECTION_REQUIRED[tag] || []) {
      if (!attrs.has(required)) addNode(section.header, "error", `[${tag}] is missing required attribute '${required}'`)
    }

    const attrValue = (key) => attrs.get(key)?.value

    if (tag === "gd_scene" || tag === "gd_resource") {
      const format = attrValue("format")
      if (format && format.kind === "number") {
        if (format.value > 4)
          addNode(format.node, "error", "format is newer than Godot supports (max 4)")
        else if (format.value < 3)
          addNode(format.node, "warning", "Godot 3 file; Godot 4 writes format=3 or 4")
      }
      if (!format && tag === "gd_scene") addNode(section.header, "warning", "[gd_scene] usually declares format=3")
      const uid = attrValue("uid")
      if (uid && uid.kind === "string") checkPath(uid.value, uid.node, "UID")
      const loadSteps = attrValue("load_steps")
      if (loadSteps && loadSteps.kind !== "number") addNode(loadSteps.node, "warning", "load_steps must be a number")
    }

    if (tag === "gd_resource" || tag === "ext_resource" || tag === "sub_resource") {
      const type = attrValue("type")
      if (type && type.kind === "string" && !resourceClass(type.value))
        addNode(type.node, "warning", `Resource type '${type.value}' is not a known Resource class`)
    }

    if (tag === "ext_resource") {
      const id = attrValue("id")
      if (id && id.kind === "string") {
        if (!id.value) addNode(id.node, "error", "ext_resource id is empty")
        else if (extIds.has(id.value)) addNode(id.node, "error", `Duplicate resource id '${id.value}'`)
        else extIds.set(id.value, { kind: "ext", node: id.node })
      }
      const path = attrValue("path")
      if (path && path.kind === "string") checkPath(path.value, path.node, "ext_resource path")
      const uid = attrValue("uid")
      if (uid && uid.kind === "string") checkPath(uid.value, uid.node, "ext_resource uid")
      if (!path && !uid) addNode(section.header, "error", "[ext_resource] needs a path or uid")
    }

    if (tag === "sub_resource") {
      const id = attrValue("id")
      if (id && id.kind === "string") {
        if (!id.value) addNode(id.node, "error", "sub_resource id is empty")
        else if (subIds.has(id.value)) addNode(id.node, "error", `Duplicate resource id '${id.value}'`)
        else subIds.set(id.value, { kind: "sub", node: id.node })
      }
    }

    checkEntries(section.entries, tag)
  }

  // Node paths and node-specific diagnostics.
  const nodes = []
  const nodePaths = new Map()
  let rootCount = 0
  for (const section of sections) {
    if (section.tag !== "node") continue
    const attrs = attrMap(section)
    const name = attrs.get("name")?.value
    const parent = attrs.get("parent")?.value
    const type = attrs.get("type")?.value
    const instance = attrs.get("instance")?.value
    if (!name || name.kind !== "string") continue
    if (NODE_NAME_FORBIDDEN.test(name.value))
      addNode(name.node, "error", `Node name '${name.value}' contains a reserved character (. : @ / ")`)
    if (parent && parent.kind !== "string") addNode(parent.node, "error", "parent must be a string")
    if (type && type.kind !== "string") addNode(type.node, "error", "type must be a string")
    if (type && type.kind === "string" && !nodeClass(type.value))
      addNode(type.node, "warning", `Node type '${type.value}' is not a known Node class`)
    if (!type && !instance && !parent) addNode(section.header, "error", "[node] needs a type or an instance")
    if (instance && instance.kind !== "ext_resource")
      addNode(instance.node, "error", "instance must be an ExtResource reference")
    if (instance && instance.kind === "ext_resource") references.push(instance)
    const groups = attrs.get("groups")?.value
    if (groups && groups.kind === "array") {
      for (const item of groups.items)
        if (item.kind !== "string") addNode(item.node, "warning", "groups entries must be strings")
    }
    // Godot writes the instance index as a quoted number (`index="0"`), while
    // tools sometimes write it bare. Accept both spellings.
    const index = attrs.get("index")?.value
    if (index && index.kind === "string" && !/^\d+$/.test(index.value))
      addNode(index.node, "warning", "index must be a non-negative integer")
    else if (index && index.kind !== "number" && index.kind !== "string")
      addNode(index.node, "warning", "index must be a number")

    const parentPath = parent && parent.kind === "string" ? parent.value : null
    const fullPath = !parentPath ? "." : parentPath === "." ? name.value : `${parentPath}/${name.value}`
    if (!parentPath) rootCount++
    if (nodePaths.has(fullPath)) addNode(name.node, "error", `Duplicate node path '${fullPath}'`)
    else {
      nodePaths.set(fullPath, { section, name, parentPath, fullPath, type, instance })
      nodes.push({ section, attrs, name, parentPath, fullPath, type, instance })
    }
  }

  if (rootCount > 1) addNode(sections.find((s) => s.tag === "node")?.header, "error", "A scene can only have one root node")
  if (rootCount === 0 && nodes.length)
    addNode(sections.find((s) => s.tag === "node")?.header, "warning", "No root node (a node without parent) was found")

  // A path inside an instanced subtree can name nodes that this file never
  // declares: they come from the referenced scene.
  const insideInstance = (path) => {
    let current = path
    while (current) {
      const node = nodePaths.get(current)
      if (node && node.instance) return true
      if (current === ".") return false
      const slash = current.lastIndexOf("/")
      current = slash === -1 ? "." : current.slice(0, slash)
    }
    return false
  }

  for (const node of nodes) {
    if (node.parentPath && node.parentPath !== "." && !nodePaths.has(node.parentPath) && !insideInstance(node.parentPath))
      addNode(node.attrs.get("parent")?.value.node, "error", `Parent node '${node.parentPath}' does not exist`)
    if (!node.type && !node.instance && node.parentPath && !insideInstance(node.parentPath))
      addNode(node.section.header, "warning", "[node] has no type or instance and no instanced ancestor")
    const owner = node.attrs.get("owner")?.value
    if (owner && owner.kind === "string" && owner.value !== "." && !nodePaths.has(owner.value) && !insideInstance(owner.value))
      addNode(owner.node, "warning", `Owner node '${owner.value}' does not exist`)
  }

  for (const section of sections) {
    const attrs = attrMap(section)
    if (section.tag === "connection") {
      for (const key of ["from", "to"]) {
        const value = attrs.get(key)?.value
        if (value && value.kind === "string" && value.value !== "." && !nodePaths.has(value.value) && !insideInstance(value.value))
          addNode(value.node, "error", `Connection ${key} node '${value.value}' does not exist`)
      }
      const flags = attrs.get("flags")?.value
      if (flags && flags.kind !== "number") addNode(flags.node, "warning", "flags must be a number")
      for (const key of ["binds", "unbinds"]) {
        const value = attrs.get(key)?.value
        if (value && value.kind !== "number" && value.kind !== "array")
          addNode(value.node, "warning", `${key} must be a number or an array`)
      }
    }
    if (section.tag === "editable") {
      const path = attrs.get("path")?.value
      if (path && path.kind === "string" && path.value !== "." && !nodePaths.has(path.value) && !insideInstance(path.value))
        addNode(path.node, "warning", `Editable node '${path.value}' does not exist`)
    }
  }

  // Resolve ExtResource/SubResource ids after all sections have been read.
  const used = new Set()
  for (const reference of references) {
    used.add(reference.id)
    const target = reference.kind === "ext_resource" ? extIds.get(reference.id) : subIds.get(reference.id)
    if (!target) {
      addNode(reference.idNode || reference.node, "error", `${reference.kind === "ext_resource" ? "Ext" : "Sub"}Resource '${reference.id}' is not declared`)
    }
  }
  if (options.checkUnusedResources) {
    for (const [id, info] of [...extIds, ...subIds])
      if (!used.has(id)) addNode(info.node, "info", `Resource id '${id}' is never referenced`)
  }

  // Surface parser error nodes as syntax diagnostics.
  const cursor = tree.cursor()
  do {
    if (cursor.type.isError) add(cursor.from, cursor.to, "error", "Unexpected syntax")
  } while (cursor.next())

  diagnostics.sort((a, b) => a.from - b.from || a.to - b.to)
  return diagnostics
}

export function godotResourceLinter(options = {}) {
  return linter((view) => validateGodotResource(view.state, options), {
    delay: options.delay ?? 250,
  })
}

export { isGodotNodeClass, isGodotObjectClass, isGodotResourceClass, GODOT_NODE_CLASSES, GODOT_RESOURCE_CLASSES }
