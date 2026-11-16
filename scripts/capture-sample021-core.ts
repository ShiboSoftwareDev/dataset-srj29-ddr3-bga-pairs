import { mkdirSync, writeFileSync } from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"

// Run with Bun so the unchanged published TSX can be imported directly. Resolve
// Core and React from the reproduction runtime, not from this dataset's deps.
const [sourceDirectory, outputFile] = process.argv.slice(2)
if (!sourceDirectory || !outputFile) {
  throw new Error("Usage: bun scripts/capture-sample021-core.ts <source-directory> <output-srj>")
}
const sourceRoot = path.resolve(sourceDirectory)
const { Circuit } = await import(Bun.resolveSync("@tscircuit/core", sourceRoot))
const { createElement } = await import(Bun.resolveSync("react", sourceRoot))
const { default: Board } = await import(pathToFileURL(path.join(sourceRoot, "index.circuit.tsx")).href)
const circuit = new Circuit({ platform: { partsEngine: null } })
circuit.on("autorouting:start", (event) => {
  mkdirSync(path.dirname(path.resolve(outputFile)), { recursive: true })
  writeFileSync(outputFile, `${JSON.stringify(event.simpleRouteJson, null, 2)}\n`)
  console.log(`Captured Core ${circuit.getCoreVersion()} autorouting:start input: ${outputFile}`)
  console.log(JSON.stringify(event.simpleRouteJson.differentialPairs, null, 2))
  // Capture the input before the first routing algorithm runs.
  process.exit(0)
})
circuit.add(createElement(Board))
await circuit.renderUntilSettled()
throw new Error("Core did not emit an autorouting:start input; do not import inferred constraints")
