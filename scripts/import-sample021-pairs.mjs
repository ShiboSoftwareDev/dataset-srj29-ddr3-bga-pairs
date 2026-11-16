import { createHash } from "node:crypto"
import { readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { validateDifferentialPairs } from "./validate-differential-pairs.mjs"

// Resolve Core's SRJ lane identifiers through source_trace_id, preserving every
// emitted numeric limit. Never infer limits from names or supply defaults here.
export function importSample021Pairs(map, srj) {
  const netByTraceId = new Map(map.connections.flatMap((connection) =>
    connection.sourcePath.filter((item) => item.type === "source_trace")
      .map((item) => [item.id, connection.net])))
  const netByConnectionName = new Map(srj.connections.map((connection) => [
    connection.name,
    netByTraceId.get(connection.source_trace_id) ?? connection.name,
  ]))
  validateDifferentialPairs(srj.differentialPairs, new Set(netByConnectionName.keys()), "Core SRJ")
  const imported = srj.differentialPairs.map((pair) => ({
    ...pair,
    connectionNames: pair.connectionNames.map((name) => netByConnectionName.get(name)),
  }))
  if (imported.length !== map.differentialPairs.length) throw new Error("Core SRJ must contain all three sample021 pairs")
  const used = new Set()
  return map.differentialPairs.map((sourcePair) => {
    const matches = imported.filter((pair) =>
      pair.connectionNames.every((name, index) => name === sourcePair.connectionNames[index]))
    if (matches.length !== 1 || used.has(matches[0])) throw new Error(`Core SRJ must contain exactly one ${sourcePair.name}`)
    used.add(matches[0])
    return { name: sourcePair.name, ...matches[0] }
  })
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const srjPath = process.argv[2]
  if (!srjPath) throw new Error("Usage: node scripts/import-sample021-pairs.mjs <captured-core-input.srj.json>")
  const mapPath = fileURLToPath(new URL("../reference/sample021-am62l-lpddr4-breakout-repro.json", import.meta.url))
  const map = JSON.parse(await readFile(mapPath, "utf8"))
  const srjText = await readFile(srjPath, "utf8")
  map.differentialPairs = importSample021Pairs(map, JSON.parse(srjText))
  await writeFile(mapPath, `${JSON.stringify(map, null, 2)}\n`)
  console.log(`Imported all three Core pair constraints (SRJ SHA-256: ${createHash("sha256").update(srjText).digest("hex")})`)
}
