import { styleTags, tags as t } from "@lezer/highlight"

// Node names must match the rules in godot-resource.grammar.
export const godotResourceHighlighting = styleTags({
  SectionTag: t.definitionKeyword,
  AttributeKey: t.attributeName,
  PropertyKey: t.propertyName,

  TypeName: t.typeName,
  ObjectTag: t.special(t.typeName),
  ArrayTag: t.special(t.typeName),
  DictionaryTag: t.special(t.typeName),
  ExtResourceTag: t.special(t.typeName),
  SubResourceTag: t.special(t.typeName),
  ResourceTag: t.special(t.typeName),

  String: t.string,
  StringName: t.special(t.string),
  ColorLiteral: t.color,
  Number: t.number,
  True: t.bool,
  False: t.bool,
  Null: t.null,
  Atom: t.atom,

  Comment: t.lineComment,

  "=": t.definitionOperator,
  "( )": t.paren,
  "[ ]": t.squareBracket,
  "{ }": t.brace,
  ", :": t.separator,
})
