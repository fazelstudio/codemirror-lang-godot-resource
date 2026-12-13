// Helpers shared by the semantic linter and the embedded highlighter.

export const RESOURCE_PATH_RE = /(?:res|user):\/\/[^\s"']*/g
export const UID_RE = /\buid:\/\/[A-Za-z0-9]+/g

// Decode a Godot resource string. `map[i]` is the raw [from, to) range that
// produced logical code unit `i`; offsets are shifted by `start`.
export function unescapeGodotString(raw, start = 0) {
  let text = ""
  const map = []
  for (let index = 0; index < raw.length; index++) {
    const ch = raw[index]
    if (ch !== "\\" || index + 1 >= raw.length) {
      text += ch
      map.push([start + index, start + index + 1])
      continue
    }
    const next = raw[index + 1]
    let decoded = next
    let length = 2
    if (next === "n") decoded = "\n"
    else if (next === "t") decoded = "\t"
    else if (next === "r") decoded = "\r"
    else if (next === "b") decoded = "\b"
    else if (next === "f") decoded = "\f"
    else if (next === "a") decoded = "\x07"
    else if (next === "v") decoded = "\v"
    else if (next === "u" && /^[0-9a-fA-F]{4}/.test(raw.slice(index + 2, index + 6))) {
      decoded = String.fromCharCode(parseInt(raw.slice(index + 2, index + 6), 16))
      length = 6
    } else if (next === "U" && /^[0-9a-fA-F]{8}/.test(raw.slice(index + 2, index + 10))) {
      decoded = String.fromCodePoint(parseInt(raw.slice(index + 2, index + 10), 16))
      length = 10
    } else if (next === "x" && /^[0-9a-fA-F]{2}/.test(raw.slice(index + 2, index + 4))) {
      decoded = String.fromCharCode(parseInt(raw.slice(index + 2, index + 4), 16))
      length = 4
    }
    for (let unit = 0; unit < decoded.length; unit++)
      map.push([start + index, start + index + length])
    text += decoded
    index += length - 1
  }
  return { text, map }
}

// Decode a complete String/StringName token, including its delimiters.
export function decodeGodotStringToken(raw) {
  let inner = raw
  if (inner.startsWith("&\"") || inner.startsWith("@\"")) inner = inner.slice(1)
  if (inner.length >= 2 && inner[0] === '"' && inner[inner.length - 1] === '"')
    inner = inner.slice(1, -1)
  return unescapeGodotString(inner).text
}

export function resourcePathProblem(value) {
  if (value.startsWith("uid://")) {
    return /^uid:\/\/[a-z0-9]+$/.test(value)
      ? null
      : "UID must look like uid:// followed by lowercase base-32 characters"
  }
  const match = /^(res|user):\/\/(.*)$/s.exec(value)
  if (!match) return null
  const path = match[2]
  if (!path) return `${match[1]}:// path is empty`
  if (path.includes("\\")) return "Resource paths use forward slashes, not backslashes"
  if (path.split("/").includes("..")) return "Resource path escapes its root with .."
  if (path.includes("//")) return "Resource path contains an empty segment"
  return null
}
