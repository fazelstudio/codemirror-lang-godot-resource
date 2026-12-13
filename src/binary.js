// Godot binary resource header reader.
//
// Binary `.res`/`.scn` files are not text: they use `RSRC` (or `RSCC` when the
// whole file is block-compressed) and a binary Variant stream. CodeMirror
// languages operate on text, so this module provides detection and metadata
// instead of pretending a binary file is editable source. Text `.tscn`,
// `.tres`, `project.godot`, `.import` and `.gdextension` remain fully parsed by
// the Lezer grammar.

const MAGIC = {
  RSRC: "RSRC",
  RSCC: "RSCC",
  GDSC: "GDSC",
}

function toBytes(input) {
  if (input instanceof Uint8Array) return input
  if (input instanceof ArrayBuffer) return new Uint8Array(input)
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
  throw new TypeError("Expected a Uint8Array, ArrayBuffer, or ArrayBuffer view")
}

function ascii(bytes, start) {
  return String.fromCharCode(bytes[start], bytes[start + 1], bytes[start + 2], bytes[start + 3])
}

export function isBinaryGodotResource(input) {
  const bytes = toBytes(input)
  if (bytes.length < 4) return false
  const magic = ascii(bytes, 0)
  return magic === MAGIC.RSRC || magic === MAGIC.RSCC || magic === MAGIC.GDSC
}

function readUnicodeString(view, offset, littleEndian) {
  if (offset + 4 > view.byteLength) throw new RangeError("Truncated string length")
  const length = view.getUint32(offset, littleEndian)
  offset += 4
  if (length === 0) return { value: "", offset }
  if (length > view.byteLength - offset) throw new RangeError("Truncated string data")
  const bytes = new Uint8Array(view.buffer, view.byteOffset + offset, length)
  let end = bytes.length
  while (end > 0 && bytes[end - 1] === 0) end--
  const value = new TextDecoder("utf-8").decode(bytes.subarray(0, end))
  return { value, offset: offset + length }
}

/**
 * Read the header of a Godot binary resource.
 *
 * Returns `null` for text data and a metadata object for `RSRC`/`GDSC`. For
 * `RSCC`, only the compression envelope is available without decompressing the
 * payload.
 */
export function readGodotBinaryHeader(input) {
  const bytes = toBytes(input)
  if (bytes.length < 4) return null
  const magic = ascii(bytes, 0)
  if (magic === MAGIC.RSCC) {
    if (bytes.length < 16) return { binary: true, magic, compressed: true, truncated: true }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    return {
      binary: true,
      magic,
      compressed: true,
      compressionMode: view.getUint32(4, true),
      blockSize: view.getUint32(8, true),
      uncompressedSize: view.getUint32(12, true),
      byteLength: bytes.length,
    }
  }
  if (magic !== MAGIC.RSRC && magic !== MAGIC.GDSC) return null
  if (bytes.length < 24) return { binary: true, magic, truncated: true }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const bigEndian = view.getUint32(4, true) !== 0
  const little = !bigEndian
  const result = {
    binary: true,
    magic,
    compressed: false,
    bigEndian,
    useReal64: view.getUint32(8, little) !== 0,
    engine: {
      major: view.getUint32(12, little),
      minor: view.getUint32(16, little),
    },
    formatVersion: view.getUint32(20, little),
    byteLength: bytes.length,
  }

  let offset = 24
  try {
    const type = readUnicodeString(view, offset, little)
    result.type = type.value
    offset = type.offset
    if (offset + 8 + 4 + 8 > view.byteLength) return result
    result.importMetadataOffset = Number(view.getBigUint64(offset, little))
    offset += 8
    const flags = view.getUint32(offset, little)
    offset += 4
    result.flags = {
      namedSceneIds: (flags & 1) !== 0,
      uids: (flags & 2) !== 0,
      realIsDouble: (flags & 4) !== 0,
      hasScriptClass: (flags & 8) !== 0,
    }
    // The field is always present; it is only meaningful when the UID flag is
    // set (otherwise the engine writes zero and treats the id as invalid).
    const uid = Number(view.getBigUint64(offset, little))
    offset += 8
    if (result.flags.uids) result.uid = uid
    if (result.flags.hasScriptClass && offset + 4 <= view.byteLength) {
      const scriptClass = readUnicodeString(view, offset, little)
      result.scriptClass = scriptClass.value
      offset = scriptClass.offset
    }
  } catch {
    result.truncated = true
  }
  return result
}

export function describeGodotBinary(input) {
  const header = readGodotBinaryHeader(input)
  if (!header) return "Not a Godot binary resource"
  if (header.compressed) {
    return `Godot compressed binary resource (${header.magic}, ${header.uncompressedSize ?? "?"} bytes uncompressed)`
  }
  if (header.truncated) return `Truncated Godot binary resource (${header.magic})`
  const version = `${header.engine?.major ?? "?"}.${header.engine?.minor ?? "?"}`
  return `${header.type || "Resource"} — Godot ${version} binary resource, format ${header.formatVersion}, ${header.bigEndian ? "big" : "little"}-endian`
}

export { MAGIC as GODOT_BINARY_MAGIC }
