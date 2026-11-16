import { createHash } from "node:crypto"
import { createRequire } from "node:module"
import { readFile, readdir, writeFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { validateDifferentialPairs } from "./validate-differential-pairs.mjs"

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const samplesDir = path.join(repoRoot, "samples")
const snapshotsDir = path.join(repoRoot, "snapshots")
const referenceManifest = JSON.parse(await readFile(path.join(repoRoot, "reference", "reference-manifest.json"), "utf8"))
const require = createRequire(import.meta.url)
const exportedDataset = require(path.join(repoRoot, "index.js"))
const EPSILON = 1e-7
const ROUTED_CONNECTION_COUNT = 16

const assert = (condition, message) => {
  if (!condition) throw new Error(message)
}
const round = (value, precision = 5) => Number(value.toFixed(precision))
const sha256 = (value) => createHash("sha256").update(value).digest("hex")
const containsPoint = (obstacle, point) =>
  Math.abs(obstacle.center.x - point.x) <= EPSILON && Math.abs(obstacle.center.y - point.y) <= EPSILON
const boxesOverlap = (a, b) =>
  Math.abs(a.center.x - b.center.x) * 2 < a.width + b.width - EPSILON &&
  Math.abs(a.center.y - b.center.y) * 2 < a.height + b.height - EPSILON
const getBounds = (pads) => ({
  minX: Math.min(...pads.map((pad) => pad.center.x - pad.width / 2)),
  maxX: Math.max(...pads.map((pad) => pad.center.x + pad.width / 2)),
  minY: Math.min(...pads.map((pad) => pad.center.y - pad.height / 2)),
  maxY: Math.max(...pads.map((pad) => pad.center.y + pad.height / 2)),
})
const getMinimumPitch = (packageData) => typeof packageData.pitch === "number"
  ? packageData.pitch
  : packageData.pitch.minimum

const sampleFiles = (await readdir(samplesDir)).filter((file) => /^sample\d{3}\.json$/.test(file)).sort()
const snapshotFiles = (await readdir(snapshotsDir)).filter((file) => /^sample\d{3}\.svg$/.test(file)).sort()
assert(referenceManifest.length === 21, `Expected 21 reference maps, found ${referenceManifest.length}`)
assert(sampleFiles.length === 21, `Expected 21 samples, found ${sampleFiles.length}`)
assert(snapshotFiles.length === 21, `Expected 21 circuit-to-svg snapshots, found ${snapshotFiles.length}`)
assert(new Set(referenceManifest.map((entry) => entry.board)).size === 21, "Reference manifest repeats a board")
assert(new Set(referenceManifest.map((entry) => entry.repository)).size === 21, "Reference manifest repeats a repository")
assert(new Set(referenceManifest.map((entry) => entry.endpointMapSha256)).size === 21, "Reference manifest repeats an endpoint map")

const report = {
  datasetName: "dataset-srj29-ddr3-bga-pairs",
  validatedAt: new Date().toISOString(),
  referenceCount: referenceManifest.length,
  totalReferenceEndpointPairs: referenceManifest.reduce((sum, entry) => sum + entry.connectionCount, 0),
  totalRoutedEndpointPairs: 0,
  checks: [
    "21 sequential package exports and circuit-to-svg snapshots",
    "20 different commit-pinned DDR3 board sources plus one version-pinned published tscircuit reproduction",
    "21 unique canonical memory-ball-to-controller-ball endpoint maps",
    "real 78-ball x8 or 96-ball x16 DDR3 package pad populations",
    "exact published 200-ball MT53E1G16D1ZW and 373-ball AM62L32 pad geometry",
    "exact published sample021 board size, 8-layer stack, design rules, placement, rotations, buses, and all 33 endpoint pairs",
    "real controller/FPGA/SoC BGA package pad populations and pitch",
    "exact selected sample-to-reference endpoint, net, part, and pad-count agreement",
    "exactly two non-overlapping BGA pad fields per sample",
    "12 mm or larger physical BGA pad-field corridor",
    "source-land-specific trace-channel and dogbone-via clearance",
    "18 or more total layers selected from routed pad depth and route count",
    "all package pads and connection endpoints inside the board outline",
    "every bus and differential-pair constraint references existing nets",
    "required pair lengthTolerance and optional traceGap/maxUncoupledLength are finite non-negative numbers",
  ],
  sources: [],
  samples: [],
}

for (const [index, file] of sampleFiles.entries()) {
  const expectedId = `sample${String(index + 1).padStart(3, "0")}`
  const manifestEntry = referenceManifest[index]
  assert(manifestEntry.sampleId === expectedId, `${file}: reference manifest order differs`)
  const mapPath = path.join(repoRoot, manifestEntry.mapFile)
  const mapText = await readFile(mapPath, "utf8")
  const map = JSON.parse(mapText)
  const isPublishedRepro = map.sampleType === "published-tscircuit-repro"
  const sample = JSON.parse(await readFile(path.join(samplesDir, file), "utf8"))
  const snapshotFile = `${expectedId}.svg`
  assert(snapshotFiles[index] === snapshotFile, `${file}: missing sequential snapshot ${snapshotFile}`)
  const snapshotSvg = await readFile(path.join(snapshotsDir, snapshotFile), "utf8")
  assert(snapshotSvg.includes("data-circuit-to-svg-version="), `${file}: snapshot was not generated by circuit-to-svg`)
  const snapshotPadCount = snapshotSvg.match(/data-type="pcb_smtpad"/g)?.length ?? 0
  const snapshotRatsnestCount = snapshotSvg.match(/data-type="pcb_rats_nest"/g)?.length ?? 0

  assert(sample.id === expectedId, `${file}: expected id ${expectedId}, found ${sample.id}`)
  assert(exportedDataset[expectedId] && exportedDataset.dataset?.[expectedId], `${file}: missing package export`)
  assert(!sample.traces || sample.traces.length === 0, `${file}: benchmark input must be unrouted`)
  assert(sample.allowViaInPad === false, `${file}: via-in-pad must remain disabled`)
  if (isPublishedRepro) {
    assert(sample.layerCount === map.board.layerCount, `${file}: published layer count differs`)
    assert(sample.layerCount === 8, `${file}: expected the published 8-layer stack`)
    for (const key of [
      "minTraceWidth",
      "nominalTraceWidth",
      "minViaHoleDiameter",
      "minViaPadDiameter",
      "minTraceToPadEdgeClearance",
      "minViaEdgeToPadEdgeClearance",
      "minViaHoleEdgeToViaHoleEdgeClearance",
      "minPadEdgeToPadEdgeClearance",
      "minBoardEdgeClearance",
    ]) {
      assert(sample[key] === map.board[key], `${file}: published ${key} differs`)
    }
    assert(map.referenceDesign.packageName === "@tsci/0hmX.am62l-lpddr4-breakout-repro", `${file}: wrong published package`)
    assert(map.referenceDesign.packageVersion === "1.0.5", `${file}: wrong published package version`)
    assert(/^[a-f0-9]{64}$/.test(map.referenceDesign.circuitJsonSha256), `${file}: missing source Circuit JSON hash`)
  } else {
    assert(sample.layerCount >= 18 && sample.layerCount <= 24 && sample.layerCount % 2 === 0, `${file}: invalid layer count ${sample.layerCount}`)
  }
  assert(sample.metadata.referenceDesign.board === map.referenceDesign.board, `${file}: wrong board reference`)
  assert(sample.metadata.referenceDesign.repository === map.referenceDesign.repository, `${file}: wrong source repository`)
  assert(sample.metadata.referenceDesign.commit === map.referenceDesign.commit, `${file}: wrong source commit`)
  assert(sample.metadata.referenceDesign.sourceUrl === map.referenceDesign.sourceUrl, `${file}: wrong source URL`)
  assert(sample.metadata.referenceDesign.endpointMapSha256 === map.endpointMapSha256, `${file}: wrong endpoint hash`)
  assert(sample.metadata.referenceDesign.connectionMapFile === manifestEntry.mapFile, `${file}: wrong map file`)
  if (!isPublishedRepro) assert(map.referenceDesign.sourceUrl.includes(map.referenceDesign.commit), `${file}: primary source URL is not commit-pinned`)
  assert(map.connections.length === manifestEntry.connectionCount, `${file}: manifest connection count differs`)
  if (isPublishedRepro) {
    assert(map.connections.length === 33, `${file}: expected all 33 published DDR connections`)
    assert(sample.connections.length === 33, `${file}: expected all 33 published routed connections`)
  } else {
    assert(map.connections.length >= 35 && map.connections.length <= 60, `${file}: implausible DDR3 signal count ${map.connections.length}`)
    assert(sample.connections.length === ROUTED_CONNECTION_COUNT, `${file}: expected ${ROUTED_CONNECTION_COUNT} routed connections, found ${sample.connections.length}`)
  }
  assert(sample.metadata.referenceDesign.directConnectionCount === sample.connections.length, `${file}: routed connection metadata differs`)
  assert(sample.metadata.referenceDesign.sourceDirectConnectionCount === map.connections.length, `${file}: source connection metadata differs`)

  const memoryMetadata = sample.metadata.memory ?? sample.metadata.ddr3
  const memoryPads = sample.obstacles.filter((obstacle) => obstacle.componentId === memoryMetadata.componentId)
  const controllerPads = sample.obstacles.filter((obstacle) => obstacle.componentId === sample.metadata.controller.componentId)
  if (isPublishedRepro) {
    assert(memoryPads.length === 200, `${file}: LPDDR4 package must retain all 200 published balls`)
    assert(controllerPads.length === 373, `${file}: AM62L32 package must retain all 373 published balls`)
    assert(memoryMetadata.technology === "LPDDR4", `${file}: wrong memory technology`)
  } else {
    assert([78, 96].includes(memoryPads.length), `${file}: DDR3 package has ${memoryPads.length} pads, expected a real 78/96-ball package`)
  }
  assert(memoryPads.length === map.memory.padCount && memoryMetadata.padCount === map.memory.padCount, `${file}: memory pad count differs from source footprint`)
  assert(controllerPads.length === map.controller.padCount && sample.metadata.controller.padCount === map.controller.padCount, `${file}: controller pad count differs from source footprint`)
  assert(sample.obstacles.length === map.memory.padCount + map.controller.padCount, `${file}: unexpected non-package obstacles`)
  if (!isPublishedRepro) assert(map.memory.pitch >= 0.75 && map.memory.pitch <= 0.85, `${file}: implausible DDR3 pitch ${map.memory.pitch}`)
  assert(map.controller.pitch >= 0.5 && map.controller.pitch <= 1.01, `${file}: implausible BGA pitch ${map.controller.pitch}`)
  assert(map.controller.padCount >= 250, `${file}: paired controller is not a substantial BGA`)
  assert(memoryMetadata.partNumber === map.memory.partNumber, `${file}: wrong memory part`)
  assert(sample.metadata.controller.partNumber === map.controller.partNumber, `${file}: wrong controller part`)
  assert(snapshotPadCount === sample.obstacles.length, `${file}: snapshot has ${snapshotPadCount}/${sample.obstacles.length} package pads`)
  assert(snapshotRatsnestCount === sample.connections.length * 2, `${file}: snapshot has ${snapshotRatsnestCount}/${sample.connections.length * 2} ratsnest segments`)

  const memoryPadByBall = new Map(memoryPads.map((pad) => [pad.ballName, pad]))
  const controllerPadByBall = new Map(controllerPads.map((pad) => [pad.ballName, pad]))
  assert(memoryPadByBall.size === memoryPads.length, `${file}: duplicate memory balls`)
  assert(controllerPadByBall.size === controllerPads.length, `${file}: duplicate controller balls`)
  assert(new Set(sample.obstacles.map((obstacle) => obstacle.obstacleId)).size === sample.obstacles.length, `${file}: duplicate obstacle IDs`)
  for (const sourcePad of map.memory.pads) {
    const pad = memoryPadByBall.get(sourcePad.ball)
    assert(pad, `${file}: source memory ball ${sourcePad.ball} is absent`)
    assert(pad.width === sourcePad.width && pad.height === sourcePad.height, `${file}: memory land ${sourcePad.ball} differs from source footprint`)
    if (isPublishedRepro) {
      assert(pad.obstacleId === sourcePad.obstacleId, `${file}: memory land ${sourcePad.ball} changed identity`)
      assert(pad.shape === sourcePad.shape, `${file}: memory land ${sourcePad.ball} changed shape`)
      assert(pad.center.x === sourcePad.x && pad.center.y === sourcePad.y, `${file}: memory land ${sourcePad.ball} moved`)
    }
  }
  for (const sourcePad of map.controller.pads) {
    const pad = controllerPadByBall.get(sourcePad.ball)
    assert(pad, `${file}: source controller ball ${sourcePad.ball} is absent`)
    assert(pad.width === sourcePad.width && pad.height === sourcePad.height, `${file}: controller land ${sourcePad.ball} differs from source footprint`)
    if (isPublishedRepro) {
      assert(pad.obstacleId === sourcePad.obstacleId, `${file}: controller land ${sourcePad.ball} changed identity`)
      assert(pad.shape === sourcePad.shape, `${file}: controller land ${sourcePad.ball} changed shape`)
      assert(pad.center.x === sourcePad.x && pad.center.y === sourcePad.y, `${file}: controller land ${sourcePad.ball} moved`)
    }
  }

  const sampleConnectionByName = new Map(sample.connections.map((connection) => [connection.name, connection]))
  assert(sampleConnectionByName.size === sample.connections.length, `${file}: duplicate benchmark connection names`)
  assert(new Set(Object.values(sample.metadata.referenceNetByConnection)).size === sample.connections.length, `${file}: duplicate reference board nets`)
  const mappedConnectionByName = new Map(map.connections.map((mapped) => {
    const expectedConnectionName = isPublishedRepro
      ? mapped.net
      : `DDR3_${String(mapped.memory.ball).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "")}_${String(mapped.net).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "")}`
    return [expectedConnectionName, mapped]
  }))
  for (const connection of sample.connections) {
    const mapped = mappedConnectionByName.get(connection.name)
    assert(mapped, `${file}: routed net ${connection.name} is absent from the source map`)
    const expectedConnectionName = connection.name
    assert(connection.pointsToConnect.length === 2, `${file}: ${mapped.net} must have two endpoints`)
    const memoryPad = memoryPadByBall.get(mapped.memory.ball)
    const controllerPad = controllerPadByBall.get(mapped.controller.ball)
    assert(memoryPad?.vendorPinName === mapped.memory.signal, `${file}: ${mapped.net} wrong memory signal at ${mapped.memory.ball}`)
    assert(controllerPad?.vendorPinName === mapped.controller.signal, `${file}: ${mapped.net} wrong controller signal at ${mapped.controller.ball}`)
    assert(memoryPad.connectedTo.includes(expectedConnectionName), `${file}: ${mapped.net} absent from memory ball ${mapped.memory.ball}`)
    assert(controllerPad.connectedTo.includes(expectedConnectionName), `${file}: ${mapped.net} absent from controller ball ${mapped.controller.ball}`)
    assert(connection.pointsToConnect.some((point) => containsPoint(memoryPad, point)), `${file}: ${mapped.net} has no point on memory ball ${mapped.memory.ball}`)
    assert(connection.pointsToConnect.some((point) => containsPoint(controllerPad, point)), `${file}: ${mapped.net} has no point on controller ball ${mapped.controller.ball}`)
    assert(sample.metadata.referenceNetByConnection[expectedConnectionName] === mapped.net, `${file}: ${mapped.net} reference-net metadata differs`)
    const endpoint = sample.metadata.endpointBallsByConnection[expectedConnectionName]
    const recordedMemoryBall = endpoint?.memoryBall ?? endpoint?.ddr3Ball
    assert(recordedMemoryBall === mapped.memory.ball && endpoint?.controllerBall === mapped.controller.ball, `${file}: ${mapped.net} endpoint metadata differs`)
    assert(JSON.stringify(endpoint.sourcePath) === JSON.stringify(mapped.sourcePath), `${file}: ${mapped.net} source path differs`)
  }

  for (const obstacle of sample.obstacles) {
    assert(obstacle.type === "rect", `${file}: non-rect obstacle ${obstacle.obstacleId}`)
    assert(obstacle.layers.length === 1 && obstacle.layers[0] === "top", `${file}: package pad must be top-side`)
    assert(obstacle.width > 0 && obstacle.height > 0, `${file}: non-positive land size`)
    assert(obstacle.center.x - obstacle.width / 2 >= sample.bounds.minX - EPSILON, `${file}: ${obstacle.ballName} exceeds minX`)
    assert(obstacle.center.x + obstacle.width / 2 <= sample.bounds.maxX + EPSILON, `${file}: ${obstacle.ballName} exceeds maxX`)
    assert(obstacle.center.y - obstacle.height / 2 >= sample.bounds.minY - EPSILON, `${file}: ${obstacle.ballName} exceeds minY`)
    assert(obstacle.center.y + obstacle.height / 2 <= sample.bounds.maxY + EPSILON, `${file}: ${obstacle.ballName} exceeds maxY`)
  }
  for (let a = 0; a < sample.obstacles.length - 1; a++) {
    for (let b = a + 1; b < sample.obstacles.length; b++) {
      assert(!boxesOverlap(sample.obstacles[a], sample.obstacles[b]), `${file}: overlapping pads ${sample.obstacles[a].obstacleId} and ${sample.obstacles[b].obstacleId}`)
    }
  }

  const connectionNames = new Set(sample.connections.map((connection) => connection.name))
  validateDifferentialPairs(sample.differentialPairs, connectionNames, file)
  assert(sample.differentialPairs.length >= 1, `${file}: no DQS/clock differential pair metadata`)
  for (const bus of sample.buses ?? []) {
    assert(bus.connectionNames.length > 0 && bus.connectionNames.every((name) => connectionNames.has(name)), `${file}: invalid bus ${bus.busId}`)
  }
  assert(new Set(sample.buses.flatMap((bus) => bus.connectionNames)).size === sample.connections.length, `${file}: bus groups do not cover every connection exactly once`)

  const packageClearance = (packageData, enforce) => {
    const maximumPadWidth = Math.max(...packageData.pads.map((pad) => Math.max(pad.width, pad.height)))
    const maximumPadHalfDiagonal = Math.max(
      ...packageData.pads.map((pad) => Math.hypot(pad.width, pad.height) / 2),
    )
    const pitch = getMinimumPitch(packageData)
    const traceChannel = pitch - maximumPadWidth
    const traceChannelNeed = sample.minTraceWidth + 2 * sample.minTraceToPadEdgeClearance
    const dogboneClearance = pitch / Math.sqrt(2) - maximumPadHalfDiagonal - sample.minViaPadDiameter / 2
    if (enforce) {
      assert(traceChannel + EPSILON >= traceChannelNeed, `${file}: ${packageData.reference} between-ball trace channel is too narrow`)
      assert(dogboneClearance + EPSILON >= sample.minViaEdgeToPadEdgeClearance, `${file}: ${packageData.reference} dogbone via cannot fit`)
    }
    return { traceChannel, dogboneClearance }
  }
  const memoryClearance = packageClearance(map.memory, !isPublishedRepro)
  const controllerClearance = packageClearance(map.controller, !isPublishedRepro)

  const memoryBounds = getBounds(memoryPads)
  const controllerBounds = getBounds(controllerPads)
  const measuredGap = memoryBounds.maxX < controllerBounds.minX
    ? controllerBounds.minX - memoryBounds.maxX
    : memoryBounds.minX - controllerBounds.maxX
  if (!isPublishedRepro) assert(measuredGap >= 12 - EPSILON, `${file}: BGA gap ${measuredGap} mm is too tight`)
  assert(Math.abs(measuredGap - sample.metadata.placement.componentGap) <= 0.01, `${file}: gap metadata differs from geometry`)

  const availableRoutingLayers = sample.layerCount - 2
  const connectionsPerInnerLayer = sample.connections.length / availableRoutingLayers
  if (!isPublishedRepro) {
    assert(availableRoutingLayers >= 14, `${file}: fewer than 14 routing layers available`)
    assert(connectionsPerInnerLayer <= 3.5, `${file}: conservative layer burden exceeded`)
    const requiredDepthLayers = Math.max(
      sample.metadata.feasibility.connectedDdr3EdgeDepth,
      sample.metadata.feasibility.connectedControllerEdgeDepth,
    ) * 2 + 6
    assert(sample.layerCount + EPSILON >= requiredDepthLayers, `${file}: too few layers for connected BGA depth`)
  } else {
    assert(sample.bounds.minX === -22.5 && sample.bounds.maxX === 22.5, `${file}: published board width changed`)
    assert(sample.bounds.minY === -12.5 && sample.bounds.maxY === 12.5, `${file}: published board height changed`)
    assert(JSON.stringify(sample.buses) === JSON.stringify(map.buses), `${file}: published bus declarations changed`)
    assert(JSON.stringify(sample.differentialPairs) === JSON.stringify(map.differentialPairs), `${file}: published differential pairs changed`)
  }
  const boardWidth = sample.bounds.maxX - sample.bounds.minX
  const boardHeight = sample.bounds.maxY - sample.bounds.minY
  const padAreaDensity = sample.obstacles.reduce((area, obstacle) => area + obstacle.width * obstacle.height, 0) / (boardWidth * boardHeight)
  assert(padAreaDensity < 0.2, `${file}: package-pad density is unexpectedly high`)

  report.sources.push({
    sampleId: sample.id,
    board: map.referenceDesign.board,
    repository: map.referenceDesign.repository,
    commit: map.referenceDesign.commit,
    sourcePath: map.referenceDesign.sourcePath,
    sourceUrl: map.referenceDesign.sourceUrl,
    connectionMapFile: manifestEntry.mapFile,
    connectionMapFileSha256: sha256(mapText),
    endpointMapSha256: map.endpointMapSha256,
  })
  report.samples.push({
    id: sample.id,
    board: map.referenceDesign.board,
    layerCount: sample.layerCount,
    connectionCount: sample.connections.length,
    obstacleCount: sample.obstacles.length,
    sampleType: map.sampleType ?? "real-ddr3-board",
    memoryTechnology: memoryMetadata.technology,
    memoryPadCount: memoryPads.length,
    ddr3PadCount: sample.metadata.ddr3 ? memoryPads.length : undefined,
    controllerPadCount: controllerPads.length,
    componentGap: round(measuredGap),
    minimumPitch: Math.min(getMinimumPitch(map.memory), getMinimumPitch(map.controller)),
    memoryTraceChannel: round(memoryClearance.traceChannel),
    controllerTraceChannel: round(controllerClearance.traceChannel),
    memoryDogboneClearance: round(memoryClearance.dogboneClearance),
    controllerDogboneClearance: round(controllerClearance.dogboneClearance),
    connectionsPerRoutingLayer: round(connectionsPerInnerLayer),
    padAreaDensity: round(padAreaDensity),
    differentialPairCount: sample.differentialPairs.length,
    snapshotPadCount,
    snapshotRatsnestCount,
    status: "pass",
  })
  report.totalRoutedEndpointPairs += sample.connections.length
}

assert(new Set(report.sources.map((source) => source.repository)).size === 21, "Validated samples repeat a source repository")
assert(new Set(report.sources.map((source) => source.endpointMapSha256)).size === 21, "Validated samples repeat an endpoint hash")
await writeFile(path.join(repoRoot, "validation-report.json"), `${JSON.stringify(report, null, 2)}\n`)
console.log(`Validated ${report.samples.length} unique-reference memory-to-BGA samples (${report.totalRoutedEndpointPairs} routed pairs from ${report.totalReferenceEndpointPairs} source pairs)`)
