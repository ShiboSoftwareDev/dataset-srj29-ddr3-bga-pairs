import { createHash } from "node:crypto"
import { execFileSync } from "node:child_process"
import { mkdir, readFile, writeFile, copyFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("../", import.meta.url))
const workDirectory = process.argv[2]
if (!workDirectory) throw new Error("Usage: node scripts/reproduce-sample021-export.mjs <empty-work-directory>")
const workRoot = path.resolve(workDirectory)
// A fresh directory keeps the source release, runtime and capture independent
// of the dataset's much older snapshot/autorouter development dependencies.
await mkdir(workRoot)
const provenance = JSON.parse(await readFile(path.join(root, "reference/exports/sample021-provenance.json"), "utf8"))
for (const source of provenance.sourceFiles) {
  const url = new URL("https://registry-api.tscircuit.com/package_files/get")
  url.searchParams.set("package_release_id", provenance.packageReleaseId)
  url.searchParams.set("file_path", source.path)
  const response = JSON.parse(execFileSync("curl", ["-fsSL", "--max-time", "60", url.href], { encoding: "utf8" }))
  const text = response.package_file.content_text
  if (createHash("sha256").update(text).digest("hex") !== source.sha256) {
    throw new Error(`Published ${source.path} differs from the recorded release`)
  }
  const destination = path.join(workRoot, source.path)
  await mkdir(path.dirname(destination), { recursive: true })
  await writeFile(destination, text)
}
for (const file of ["package.json", "bun.lock"]) {
  await copyFile(path.join(root, "reference/exports/runtime", file), path.join(workRoot, file))
}
execFileSync("bun", ["install", "--frozen-lockfile"], { cwd: workRoot, stdio: "inherit" })
const outputFile = path.join(workRoot, "captured-core-input.srj.json")
execFileSync("bun", [path.join(root, "scripts/capture-sample021-core.ts"), workRoot, outputFile], { cwd: workRoot, stdio: "inherit" })
console.log(`Inspect ${outputFile}, then import with node scripts/import-sample021-pairs.mjs ${outputFile}`)
