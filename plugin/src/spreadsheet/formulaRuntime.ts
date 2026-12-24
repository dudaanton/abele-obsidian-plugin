import { AlwaysSparse, DetailedCellError, HyperFormula } from 'hyperformula'

/** The formula engine, evaluated by the build on the first call (`scripts/deferred-package.mjs`). */
export function formulaEngine() {
  return { AlwaysSparse, DetailedCellError, HyperFormula }
}
