import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import Ajv2020 from "ajv/dist/2020.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..", "..");
const graphSchemaPath = path.join(repoRoot, "schema", "graph.schema.json");
const bundleSchemaPath = path.join(repoRoot, "schema", "bundle.schema.json");
const targetPath = process.argv[2];

if (!targetPath) {
  console.error(
    "usage: validate-schema <graph.json|graph.json.gz|manifest.json|skeleton.json.gz|details/*.json.gz|bundle-dir>",
  );
  process.exit(2);
}

const ajv = new Ajv2020({ allErrors: true, strict: true });
const validateGraph = ajv.compile(JSON.parse(readFileSync(graphSchemaPath, "utf8")));
const validateBundle = ajv.compile(JSON.parse(readFileSync(bundleSchemaPath, "utf8")));

function decodeJsonFile(filePath) {
  const raw = readFileSync(filePath);
  const isGzip =
    filePath.toLowerCase().endsWith(".gz") ||
    (raw.length >= 2 && raw[0] === 0x1f && raw[1] === 0x8b);
  return JSON.parse((isGzip ? gunzipSync(raw) : raw).toString("utf8"));
}

function reportInvalid(filePath, errors) {
  console.error(`invalid: ${filePath}`);
  for (const error of errors ?? []) {
    const loc = error.instancePath || "/";
    console.error(`  ${loc}: ${error.message}${error.schemaPath ? ` (${error.schemaPath})` : ""}`);
  }
}

function validateFile(filePath, expectKind) {
  const data = decodeJsonFile(filePath);
  const isBundleShard = expectKind === "bundle" || (typeof data === "object" && data !== null && "bundleFormatVersion" in data);
  const validate = isBundleShard ? validateBundle : validateGraph;
  if (validate(data)) {
    console.log(`valid: ${filePath}`);
    return true;
  }
  reportInvalid(filePath, validate.errors);
  return false;
}

const stats = statSync(targetPath);
if (stats.isDirectory()) {
  let ok = true;
  const manifestPath = path.join(targetPath, "manifest.json");
  let manifest;
  try {
    manifest = decodeJsonFile(manifestPath);
  } catch (error) {
    console.error(`invalid: ${manifestPath}: ${error instanceof Error ? error.message : error}`);
    process.exit(1);
  }
  if (!validateBundle(manifest)) {
    reportInvalid(manifestPath, validateBundle.errors);
    process.exit(1);
  }
  console.log(`valid: ${manifestPath}`);
  const skeletonPath = path.join(targetPath, manifest.skeleton.file);
  if (!validateFile(skeletonPath, "bundle")) ok = false;
  for (const entry of manifest.modules) {
    const detailPath = path.join(targetPath, entry.file);
    if (!validateFile(detailPath, "bundle")) ok = false;
  }
  if (!ok) process.exit(1);
  console.log(`valid bundle: ${targetPath} (${manifest.modules.length} detail shards)`);
} else if (!validateFile(targetPath, null)) {
  process.exit(1);
}
