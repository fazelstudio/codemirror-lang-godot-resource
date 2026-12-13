import type { Extension } from "@codemirror/state"

/**
 * Decorations for resource paths (`res://`, `user://`), `uid://` identifiers
 * and string escapes. Install it through `godotResource()`; use this export
 * only when you build the language support yourself.
 */
export function godotResourceDecorations(): Extension
