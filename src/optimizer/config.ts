export const optimizerConfig = {
  iterationsPerTable: 500,
  minIterations: 4000,
  maxIterations: 10000,
  startTemperature: 400,
  endTemperature: 3,
  stabilityTemperatureScale: 0.1,
  restartsPerStart: 1,
  topK: 8,
  polishRouteBudget: 12_000,
  minPolishEvaluations: 100,
  maxPolishEvaluations: 400,
  displacementPerMovedTable: 300,
  displacementPerTableWidth: 150,
  seedCount: 5,
  parallelSeeds: true,
  autoClusters: true,
  maxRefinePasses: 3,
}

export interface OptimizerTuning {
  finalNudgeOnly: boolean
  refinePrefilter: number
}

export const defaultOptimizerTuning: OptimizerTuning = {
  finalNudgeOnly: false,
  refinePrefilter: 0,
}

export function parseRefinePasses(value: string) {
  return /^\d+$/.test(value) ? Number(value) : undefined
}
