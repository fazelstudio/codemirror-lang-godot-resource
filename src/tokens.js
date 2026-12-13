import { ExternalTokenizer } from "@lezer/lr"
import { String as StringToken, StringName, EmptyValue } from "./parser.terms.js"

const quote = 34 // "
const backslash = 92 // \
const ampersand = 38 // &
const at = 64 // @
const openBracket = 91 // [
const closeBracket = 93 // ]
const equals = 61 // =
const semicolon = 59 // ;
const newline = 10 // \n
const carriageReturn = 13 // \r
const space = 32
const tab = 9

// Section tags that are defined by the engine. Generic ConfigFile sections
// (e.g. [application], [preset.0.options]) do not need to be listed: when the
// parser is already at the top level, a literal "[" is enough to start a
// section. The list is only used to disambiguate recovery after `key =`.
const CORE_SECTION_TAGS = new Set([
  "gd_scene",
  "gd_resource",
  "ext_resource",
  "sub_resource",
  "node",
  "connection",
  "editable",
  "resource",
  "remap",
  "deps",
  "params",
  "application",
  "audio",
  "autoload",
  "bootstrap",
  "configuration",
  "debug",
  "display",
  "dotnet",
  "editor",
  "filesystem",
  "global_group",
  "gui",
  "input",
  "internationalization",
  "layer_names",
  "libraries",
  "mono",
  "navigation",
  "network",
  "physics",
  "rendering",
  "threading",
  "xr",
])

// Property keys that Godot saves as literal multi-line strings. The value is
// still a plain string in this format; the list only stops recovery from
// cutting it when a line inside happens to look like a section header.
const MULTILINE_STRING_KEYS = /(^|\/)(script\/source|source_code|code|shader|shader_code)\s*=\s*&?"?$/

// InputStream.peek() is relative to the current position. All helpers below
// take absolute positions so they can be used both forwards and backwards.
function peekAt(input, pos) {
  return input.peek(pos - input.pos)
}

function readText(input, from, to) {
  let text = ""
  for (let pos = from; pos < to; pos++) {
    const ch = peekAt(input, pos)
    text += String.fromCharCode(ch < 0 ? 0xfffd : ch)
  }
  return text
}

function isLineSpace(ch) {
  return ch === space || ch === tab
}

function isIdentifierStart(ch) {
  return (
    (ch >= 65 && ch <= 90) || // A-Z
    (ch >= 97 && ch <= 122) || // a-z
    ch === 95 // _
  )
}

function isIdentifierPart(ch) {
  return (
    isIdentifierStart(ch) ||
    (ch >= 48 && ch <= 57) || // 0-9
    ch === 46 || // .
    ch === 58 || // :
    ch === 45 // -
  )
}

function scanTag(input, start) {
  let pos = start
  while (isLineSpace(peekAt(input, pos))) pos++
  if (!isIdentifierStart(peekAt(input, pos))) return null
  const tagStart = pos
  pos++
  while (isIdentifierPart(peekAt(input, pos))) pos++
  return { tag: readText(input, tagStart, pos), end: pos }
}

// True when the input at `start` begins a `[tag ...]` section header rather
// than an array literal. The scanner tolerates strings and nested arrays in
// header attributes.
function looksLikeSectionHeader(input, start) {
  if (peekAt(input, start) !== openBracket) return false
  const tagInfo = scanTag(input, start + 1)
  if (!tagInfo) return false

  let pos = tagInfo.end
  let depth = 0
  let inString = false
  let sawEquals = false
  let escaped = false

  while (true) {
    const ch = peekAt(input, pos)
    if (ch < 0 || ch === newline || ch === carriageReturn) return false
    if (inString) {
      if (escaped) escaped = false
      else if (ch === backslash) escaped = true
      else if (ch === quote) inString = false
      pos++
      continue
    }
    if (ch === quote) {
      inString = true
    } else if (ch === openBracket) {
      depth++
    } else if (ch === closeBracket) {
      if (depth === 0) {
        // Only whitespace may follow the closing bracket on this line.
        let after = pos + 1
        while (isLineSpace(peekAt(input, after))) after++
        const next = peekAt(input, after)
        if (next >= 0 && next !== newline && next !== carriageReturn) return false
        return sawEquals || CORE_SECTION_TAGS.has(tagInfo.tag)
      }
      depth--
    } else if (ch === equals) {
      sawEquals = true
    }
    pos++
  }
}

// Previous non-whitespace character on the same or an earlier line, skipping
// `;` comments. Used only for the short-range `key =` recovery decision.
function previousSignificant(input, start) {
  const from = Math.max(0, start - 200)
  let last = -1
  let inString = false
  let inComment = false
  let escaped = false
  for (let pos = from; pos < start; pos++) {
    const ch = peekAt(input, pos)
    if (inComment) {
      if (ch === newline || ch === carriageReturn) inComment = false
      continue
    }
    if (inString) {
      if (escaped) escaped = false
      else if (ch === backslash) escaped = true
      else if (ch === quote) inString = false
      continue
    }
    if (ch === semicolon) {
      inComment = true
      continue
    }
    if (ch === quote) {
      inString = true
      continue
    }
    if (!isLineSpace(ch) && ch !== newline && ch !== carriageReturn) last = ch
  }
  return last
}

function linePrefixEndsWithKey(input, start) {
  let from = start
  while (from > 0) {
    const ch = peekAt(input, from - 1)
    if (ch === newline || ch === carriageReturn) break
    from--
  }
  return MULTILINE_STRING_KEYS.test(readText(input, from, start).trimEnd())
}

function nextLineStartsHeader(input, pos) {
  let start = pos
  while (peekAt(input, start) === space || peekAt(input, start) === tab) start++
  if (peekAt(input, start) !== openBracket) return false
  // Only engine section tags end an unterminated string. Rich-text/BBCode
  // lines such as `[font_size=24]` look like generic config headers, so
  // accepting every tag here would cut valid multi-line strings.
  const info = scanTag(input, start + 1)
  if (!info) return false
  if (!CORE_SECTION_TAGS.has(info.tag) && !/^preset\.\d+$/.test(info.tag)) return false
  return looksLikeSectionHeader(input, start)
}

// Godot strings are double quoted and may contain literal newlines, which a
// regular Lezer token expression cannot match. They also support backslash
// escapes (\" \\ \n \uXXXX ...). StringNames use the same body with a leading
// '&' (and, for Godot 3 compatibility, a leading '@').
export const stringTokens = new ExternalTokenizer((input) => {
  let kind = StringToken

  if (input.next == ampersand || input.next == at) {
    input.advance()
    if (input.next != quote) return
    kind = StringName
  }

  if (input.next != quote) return
  const tokenStart = input.pos
  const multilineKey = linePrefixEndsWithKey(input, tokenStart)
  input.advance()

  while (true) {
    const ch = input.next
    if (ch < 0) {
      // Unterminated string: accept it to end of input so recovery does not
      // swallow the rest of the file token by token.
      input.acceptToken(kind)
      return
    }
    if (ch == quote) {
      input.advance()
      input.acceptToken(kind)
      return
    }
    if (ch == backslash) {
      input.advance()
      if (input.next >= 0) input.advance()
      continue
    }
    if ((ch === newline || ch === carriageReturn) && !multilineKey) {
      // A section header on the next line means the string was left open.
      // Stop before the line break so the header can recover immediately.
      let lookahead = input.pos + 1
      if (ch === carriageReturn && peekAt(input, lookahead) === newline) lookahead++
      if (nextLineStartsHeader(input, lookahead)) {
        input.acceptToken(kind)
        return
      }
    }
    input.advance()
  }
})

// Recovery token for `key =` followed by a section header. The parser is in a
// value position, where EmptyValue is a valid (zero-width) value. After it is
// reduced, the "[" can start a real section instead of an array.
export const recoveryTokens = new ExternalTokenizer((input) => {
  if (input.next !== openBracket) return
  if (previousSignificant(input, input.pos) !== equals) return
  if (!looksLikeSectionHeader(input, input.pos)) return
  input.acceptToken(EmptyValue, 0)
}, { contextual: true })
