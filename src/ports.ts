import type {
  DiagramFile,
  EndAnchors,
  EvaluatePositionsJob,
  EvaluateStatesJob,
  FullCandidate,
  Positions,
  PositionsScore,
  RoutedEdge,
  SavedLayout,
  SavedLayoutRead,
  SavedLayoutWrite,
  SeedJob,
  SeedResult,
} from '#src/features/layout/index'
import type {
  FixtureProfile,
  ProfileOptions,
  ProfileRun,
} from '#src/features/profile/index'
import type {
  RegisterRequest,
  RegistryRead,
  ReviewEntry,
  ReviewEvent,
  SchemaFile,
  SecretsRead,
  ServerHealth,
  ServerReply,
  UpdateResponse,
} from '#src/features/review/index'
import type { Schema } from '#src/features/schema/index'

export interface EdgeRouter {
  routeEdges: (request: {
    schema: Schema
    positions: Positions
    nudgedFallback: boolean
    markSpacing: boolean
    anchors?: EndAnchors | undefined
  }) => RoutedEdge[]
}

export interface StartLayouts {
  layered: (schema: Schema) => Promise<Positions>
  stress: (schema: Schema) => Promise<Positions>
}

export interface EvaluationPool {
  runSeedJobs: (jobs: SeedJob[]) => Promise<SeedResult[]>
  evaluateStates: (job: EvaluateStatesJob) => Promise<FullCandidate[]>
  evaluatePositions: (job: EvaluatePositionsJob) => Promise<PositionsScore[]>
}

export interface DiagramStore {
  readSchemaSource: (path: string) => Promise<string>
  readDiagram: (path: string) => Promise<DiagramFile>
  writeDiagram: (request: {
    path: string
    diagram: DiagramFile
  }) => Promise<void>
  readSavedLayout: (path: string) => Promise<SavedLayoutRead>
  writeSavedLayout: (request: {
    path: string
    layout: SavedLayout
  }) => Promise<SavedLayoutWrite>
  writeSvg: (request: { path: string; svg: string }) => Promise<void>
  writePage: (request: { path: string; html: string }) => Promise<void>
}

export interface ProfileRuns {
  runChild: (request: {
    run: ProfileRun
    options: ProfileOptions
    cpuProfile: boolean
  }) => Promise<number>
  readProfile: (run: ProfileRun) => Promise<FixtureProfile>
  writeProfile: (request: {
    run: ProfileRun
    profile: FixtureProfile
  }) => Promise<void>
  readProfiles: (tag: string) => Promise<FixtureProfile[]>
  readCpuProfile: (run: ProfileRun) => Promise<string>
  writeCpuSummary: (request: {
    run: ProfileRun
    summary: string
  }) => Promise<void>
  writeReport: (request: { name: string; report: string }) => Promise<string>
}

export interface ReviewStore {
  readRegistry: () => Promise<RegistryRead>
  writeRegistry: (entries: ReviewEntry[]) => Promise<void>
  backUpRegistry: (suffix: string) => Promise<string>
  listRegistryBackups: () => Promise<string[]>
  readDiagram: (id: string) => Promise<string | undefined>
  writeDiagram: (request: { id: string; svg: string }) => Promise<void>
}

export interface SchemaSources {
  inspect: (path: string) => Promise<SchemaFile>
  read: (path: string) => Promise<string | undefined>
}

export interface SchemaWatch {
  watch: (request: { id: string; path: string }) => void
}

export interface ReviewEvents {
  publish: (request: { id: string; event: ReviewEvent }) => void
}

export interface ReviewServer {
  health: (nonce: string) => Promise<ServerHealth>
  register: (request: {
    token: string
    schema: RegisterRequest
  }) => Promise<ServerReply<UpdateResponse>>
  shutdown: (token: string) => Promise<ServerReply<undefined>>
}

export interface ServerProcess {
  start: () => void
}

export interface ServerSecretsStore {
  read: () => Promise<SecretsRead>
}
