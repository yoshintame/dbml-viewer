import { tableGeometry } from '#src/features/layout/index'

export const textLayout = {
  tableInset: 10,
  groupInset: 12,
  clusterInset: 10,
  rowGap: 12,
  minTypeChars: 8,
  minLabelChars: 4,
  ellipsis: '…',
} as const

interface EstimateTextWidthInput {
  text: string
  charWidth: number
}

export function estimateTextWidth({ text, charWidth }: EstimateTextWidthInput) {
  return Array.from(text).length * charWidth
}

interface FitRowTextInput {
  name: string
  type: string
  width: number
}

export function fitRowText({ name, type, width }: FitRowTextInput) {
  const available = width - 2 * textLayout.tableInset - textLayout.rowGap
  const fittedType = fitText({
    text: type,
    maxWidth:
      available -
      estimateTextWidth({ text: name, charWidth: tableGeometry.nameCharWidth }),
    charWidth: tableGeometry.typeCharWidth,
    minChars: textLayout.minTypeChars,
  })
  const fittedName = fitText({
    text: name,
    maxWidth:
      available -
      estimateTextWidth({
        text: fittedType,
        charWidth: tableGeometry.typeCharWidth,
      }),
    charWidth: tableGeometry.nameCharWidth,
    minChars: textLayout.minLabelChars,
  })
  return { name: fittedName, type: fittedType }
}

interface FitLabelTextInput {
  text: string
  maxWidth: number
  charWidth: number
}

export function fitLabelText({ text, maxWidth, charWidth }: FitLabelTextInput) {
  return fitText({
    text,
    maxWidth,
    charWidth,
    minChars: textLayout.minLabelChars,
  })
}

interface FitTextInput extends FitLabelTextInput {
  minChars: number
}

function fitText({ text, maxWidth, charWidth, minChars }: FitTextInput) {
  const chars = Array.from(text)
  if (chars.length * charWidth <= maxWidth) return text

  const visible = Math.max(minChars, Math.floor(maxWidth / charWidth))
  if (visible >= chars.length) return text
  return `${chars
    .slice(0, visible - 1)
    .join('')
    .trimEnd()}${textLayout.ellipsis}`
}
