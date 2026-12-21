const safeArgument = /^[\w./@%+=:,-]+$/

export function quoteShellArgument(value: string) {
  return safeArgument.test(value)
    ? value
    : `'${value.replaceAll("'", String.raw`'\''`)}'`
}
