export interface GodotBinaryHeader {
  binary: true
  magic: "RSRC" | "RSCC" | "GDSC"
  compressed: boolean
  bigEndian?: boolean
  useReal64?: boolean
  engine?: { major: number; minor: number }
  formatVersion?: number
  type?: string
  flags?: {
    namedSceneIds: boolean
    uids: boolean
    realIsDouble: boolean
    hasScriptClass: boolean
  }
  uid?: number
  scriptClass?: string
  importMetadataOffset?: number
  compressionMode?: number
  blockSize?: number
  uncompressedSize?: number
  byteLength?: number
  truncated?: boolean
}

export function isBinaryGodotResource(data: Uint8Array | ArrayBuffer | ArrayBufferView): boolean
export function readGodotBinaryHeader(
  data: Uint8Array | ArrayBuffer | ArrayBufferView,
): GodotBinaryHeader | null
export function describeGodotBinary(data: Uint8Array | ArrayBuffer | ArrayBufferView): string
