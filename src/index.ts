import {
  LRLanguage,
  LanguageSupport,
  indentNodeProp,
  foldNodeProp,
  foldInside,
  delimitedIndent,
} from "@codemirror/language"
import type { Extension } from "@codemirror/state"
import type { EditorState } from "@codemirror/state"
import type { Diagnostic } from "@codemirror/lint"
import type { SyntaxNode } from "@lezer/common"
import { parser } from "./parser.js"

// JS modules below are checked by their own runtime tests; the public surface
// is declared here so consumers get useful TypeScript types.
import { godotResourceDecorations as decorationsExtension } from "./decorations.js"
import { godotResourceLinter as linterExtension, validateGodotResource as validateResource } from "./validate.js"
import {
  describeGodotBinary as describeBinary,
  isBinaryGodotResource as isBinary,
  readGodotBinaryHeader as readBinaryHeader,
} from "./binary.js"

export interface GodotLintOptions {
  /** Extra class names to accept in addition to the shipped Godot class list. */
  classes?: Iterable<string>
  /** Report declared ExtResource/SubResource ids that are never referenced. */
  checkUnusedResources?: boolean
  /**
   * Optional resolver for `res://` and `user://` paths. Return a message to
   * report an error, `false` for a generic "not found", or nothing when valid.
   */
  resolveResource?: (path: string, info: { kind: "path" | "uid"; node: SyntaxNode }) => string | boolean | null | undefined
  /** Maximum number of diagnostics returned by one lint pass. */
  maxDiagnostics?: number
  /** Milliseconds allowed for a full parse before validation is skipped. Defaults to 2000. */
  parseTimeout?: number
  /** Debounce delay in milliseconds. Defaults to 250. */
  delay?: number
}

export interface GodotResourceOptions extends GodotLintOptions {
  /** Set to false to disable the `res://`/`uid://`/escape decorations. */
  decorations?: boolean
  /** Set to false to disable the semantic linter. */
  lint?: boolean | GodotLintOptions
}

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

// Fold a section from the end of its header line to the end of its last entry.
function foldSection(node: SyntaxNode, state: EditorState) {
  const header = node.getChild("Section")
  if (!header) return null
  const from = state.doc.lineAt(header.to).to
  const to = state.doc.lineAt(Math.max(node.to - 1, header.to)).to
  return to > from ? { from, to } : null
}

export const godotResourceLanguage = LRLanguage.define({
  name: "godot-resource",
  parser: parser.configure({
    props: [
      indentNodeProp.add({
        Array: delimitedIndent({ closing: "]", align: false }),
        Dictionary: delimitedIndent({ closing: "}", align: false }),
        Constructor: delimitedIndent({ closing: ")", align: false }),
        ObjectValue: delimitedIndent({ closing: ")", align: false }),
      }),
      foldNodeProp.add({
        SectionBlock: foldSection,
        Array: foldInside,
        Dictionary: foldInside,
        Constructor: foldInside,
        ObjectValue: foldInside,
      }),
    ],
  }),
  languageData: {
    commentTokens: { line: ";" },
    closeBrackets: { brackets: ["(", "[", "{", '"'] },
    indentOnInput: /^\s*[)\]}]$/,
  },
})

export function godotResource(options: GodotResourceOptions = {}): LanguageSupport {
  const extensions: Extension[] = []
  if (options.decorations !== false) extensions.push(decorationsExtension() as Extension)
  if (options.lint !== false) {
    const lintOptions = typeof options.lint === "object" ? options.lint : options
    extensions.push(linterExtension(lintOptions) as Extension)
  }
  return new LanguageSupport(godotResourceLanguage, extensions)
}

export const validateGodotResource: (
  state: EditorState,
  options?: GodotLintOptions,
) => Diagnostic[] = validateResource

export const godotResourceLinter: (options?: GodotLintOptions) => Extension = linterExtension

export const isBinaryGodotResource: (data: Uint8Array | ArrayBuffer | ArrayBufferView) => boolean = isBinary
export const readGodotBinaryHeader: (
  data: Uint8Array | ArrayBuffer | ArrayBufferView,
) => GodotBinaryHeader | null = readBinaryHeader
export const describeGodotBinary: (data: Uint8Array | ArrayBuffer | ArrayBufferView) => string = describeBinary
