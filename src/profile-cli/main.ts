import { runProfileCli } from './root'

const exitCode = await runProfileCli(process.argv.slice(2))
process.exit(exitCode)
