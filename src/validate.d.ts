import type { EditorState, Extension } from "@codemirror/state"
import type { Diagnostic } from "@codemirror/lint"
import type { SyntaxNode } from "@lezer/common"

export interface GodotLintOptions {
  classes?: Iterable<string>
  checkUnusedResources?: boolean
  resolveResource?: (
    path: string,
    info: { kind: "path" | "uid"; node: SyntaxNode },
  ) => string | boolean | null | undefined
  maxDiagnostics?: number
  parseTimeout?: number
  delay?: number
}

export function validateGodotResource(state: EditorState, options?: GodotLintOptions): Diagnostic[]
export function godotResourceLinter(options?: GodotLintOptions): Extension
