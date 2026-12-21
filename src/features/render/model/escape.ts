import { escape } from 'es-toolkit/string'

const xmlCharacterRanges = [
  { from: 0x9, to: 0xa },
  { from: 0xd, to: 0xd },
  { from: 0x20, to: 0xd7ff },
  { from: 0xe000, to: 0xfffd },
  { from: 0x10000, to: 0x10ffff },
] as const

export function escapeXmlText(text: string) {
  return escape(Array.from(text).filter(isXmlCharacter).join(''))
}

export function escapeXmlAttribute(text: string) {
  return escapeXmlText(text)
    .replaceAll('\n', '&#10;')
    .replaceAll('\r', '&#13;')
    .replaceAll('\t', '&#9;')
}

function isXmlCharacter(character: string) {
  const code = character.codePointAt(0) ?? 0
  return xmlCharacterRanges.some(({ from, to }) =>
    code < from ? false : code <= to,
  )
}
