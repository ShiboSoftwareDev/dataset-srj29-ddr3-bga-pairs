export function validateDifferentialPairs(pairs, connectionNames, context) {
  if (!Array.isArray(pairs)) throw new Error(`${context}: differentialPairs must be an array`)
  for (const [index, pair] of pairs.entries()) {
    const label = `${context}: differential pair ${pair?.name ?? index + 1}`
    if (!pair || !Array.isArray(pair.connectionNames) || pair.connectionNames.length !== 2 ||
      pair.connectionNames[0] === pair.connectionNames[1] ||
      !pair.connectionNames.every((name) => typeof name === "string" && name.length > 0)) {
      throw new Error(`${label} must name two distinct nonempty connections`)
    }
    if (!pair.connectionNames.every((name) => connectionNames.has(name))) {
      throw new Error(`${label} references a missing net`)
    }
    for (const field of ["lengthTolerance", "traceGap", "maxUncoupledLength"]) {
      if (field !== "lengthTolerance" && !Object.hasOwn(pair, field)) continue
      if (!Number.isFinite(pair[field]) || pair[field] < 0) {
        throw new Error(`${label} ${field} must be a non-negative finite number`)
      }
    }
  }
}
