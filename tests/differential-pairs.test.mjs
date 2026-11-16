import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { execFileSync, spawnSync } from "node:child_process"
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import test from "node:test"
import { importSample021Pairs } from "../scripts/import-sample021-pairs.mjs"
import { validateDifferentialPairs } from "../scripts/validate-differential-pairs.mjs"

const root = fileURLToPath(new URL("../", import.meta.url))
const mapFile = "reference/sample021-am62l-lpddr4-breakout-repro.json"
const readJson = async (file) => JSON.parse(await readFile(file, "utf8"))

test("sample021 retains all three constraints captured from the published board with Core 0.0.2395", async () => {
  const provenance = await readJson(path.join(root, "reference/exports/sample021-provenance.json"))
  const captured = await readFile(path.join(root, provenance.capturedSrjFile))
  assert.equal(createHash("sha256").update(captured).digest("hex"), provenance.capturedSrjSha256)
  assert.equal(provenance.packageVersion, "1.0.5")
  assert.equal(provenance.coreVersion, "0.0.2395")
  const map = await readJson(path.join(root, mapFile))
  const imported = importSample021Pairs(map, JSON.parse(captured))
  assert.deepEqual(imported, [
    { name: "DQS0_PAIR", connectionNames: ["DQS0", "DQS0_n"], lengthTolerance: 0.1 },
    { name: "DQS1_PAIR", connectionNames: ["DQS1", "DQS1_n"], lengthTolerance: 0.1 },
    { name: "CK0_PAIR", connectionNames: ["CK0", "CK0_n"], lengthTolerance: 0.1 },
  ])
  assert.deepEqual(map.differentialPairs, imported)
  const sample = await readJson(path.join(root, "samples/sample021.json"))
  assert.deepEqual(sample.differentialPairs, imported)
})

test("all three imported pair limits survive the actual generator and dataset validation", async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), "srj29-pairs-"))
  try {
    await mkdir(path.join(temp, "scripts"))
    for (const file of ["reference", "snapshots", "index.js", "scripts/generate.mjs", "scripts/validate.mjs", "scripts/validate-differential-pairs.mjs"]) {
      await cp(path.join(root, file), path.join(temp, file), { recursive: true })
    }
    const map = await readJson(path.join(temp, mapFile))
    // Distinct values and explicit zeros catch hardcoded defaults and truthy
    // copying. These are regression inputs, not authored board constraints.
    const limits = [
      { lengthTolerance: 0, traceGap: 0, maxUncoupledLength: 0 },
      { lengthTolerance: 0.25, traceGap: 0.12, maxUncoupledLength: 2 },
      { lengthTolerance: 0.5 },
    ]
    const sourcePairs = map.differentialPairs.map((pair, index) => ({
      connectionNames: pair.connectionNames.map((name) => {
        const connection = map.connections.find((connection) => connection.net === name)
        return connection.sourcePath.find((item) => item.type === "source_trace").id
      }),
      ...limits[index],
    }))
    const srj = {
      connections: map.connections.map((connection) => ({
        name: connection.sourcePath[0].id,
        source_trace_id: connection.sourcePath[0].id,
      })),
      differentialPairs: sourcePairs,
    }
    map.differentialPairs = importSample021Pairs(map, srj)
    assert.deepEqual(map.differentialPairs.map(({ name, ...pair }) => pair), sourcePairs.map((pair, index) => ({
      connectionNames: map.differentialPairs[index].connectionNames,
      ...limits[index],
    })))
    await writeFile(path.join(temp, mapFile), JSON.stringify(map))
    execFileSync(process.execPath, [path.join(temp, "scripts/generate.mjs")])
    const samplePath = path.join(temp, "samples/sample021.json")
    const sample = await readJson(samplePath)
    assert.deepEqual(sample.differentialPairs, map.differentialPairs)
    execFileSync(process.execPath, [path.join(temp, "scripts/validate.mjs")])

    for (let index = 0; index < 3; index++) {
      const malformed = structuredClone(sample)
      delete malformed.differentialPairs[index].lengthTolerance
      await writeFile(samplePath, JSON.stringify(malformed))
      const result = spawnSync(process.execPath, [path.join(temp, "scripts/validate.mjs")], { encoding: "utf8" })
      assert.notEqual(result.status, 0)
      assert.match(result.stderr, new RegExp(`${map.differentialPairs[index].name} lengthTolerance must be a non-negative finite number`))
    }
    const missing = structuredClone(srj)
    delete missing.differentialPairs[0].lengthTolerance
    assert.throws(() => importSample021Pairs(map, missing), /lengthTolerance/)
    assert.throws(() => importSample021Pairs(map, { ...srj, differentialPairs: sourcePairs.slice(1) }), /all three/)
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
})

test("pair limits reject missing, nonnumeric, nonfinite and negative values", () => {
  const names = new Set(["P", "N"])
  const valid = { connectionNames: ["P", "N"], lengthTolerance: 0.1 }
  assert.throws(() => validateDifferentialPairs([{ connectionNames: ["P", "N"] }], names, "test"), /lengthTolerance/)
  for (const field of ["lengthTolerance", "traceGap", "maxUncoupledLength"]) {
    for (const value of [undefined, null, "0.1", true, {}, [], NaN, Infinity, -Infinity, -0.1]) {
      assert.throws(() => validateDifferentialPairs([{ ...valid, [field]: value }], names, "test"), new RegExp(field))
    }
    for (const value of [0, 0.1]) {
      assert.doesNotThrow(() => validateDifferentialPairs([{ ...valid, [field]: value }], names, "test"))
    }
    const overflow = JSON.parse(`[{"connectionNames":["P","N"],"lengthTolerance":0.1,"${field}":1e999}]`)
    assert.throws(() => validateDifferentialPairs(overflow, names, "test"), new RegExp(field))
  }
  assert.doesNotThrow(() => validateDifferentialPairs([valid], names, "test"))
})
