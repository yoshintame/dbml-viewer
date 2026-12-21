import { runBenchCli } from './root'

const exitCode = await runBenchCli(process.argv.slice(2))
process.exit(exitCode)
