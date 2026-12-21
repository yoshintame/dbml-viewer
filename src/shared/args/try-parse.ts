type ArgsResult<T> =
  | { kind: 'parsed'; args: T }
  | { kind: 'invalid'; message: string }

export function tryParseArgs<T>(parse: () => T): ArgsResult<T> {
  try {
    return { kind: 'parsed', args: parse() }
  } catch (error) {
    if (isParseArgsError(error))
      return { kind: 'invalid', message: error.message }
    throw error
  }
}

function isParseArgsError(error: unknown): error is TypeError {
  return (
    error instanceof TypeError &&
    'code' in error &&
    typeof error.code === 'string' &&
    error.code.startsWith('ERR_PARSE_ARGS_')
  )
}
