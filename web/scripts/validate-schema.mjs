import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import Ajv2020 from "ajv/dist/2020.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..", "..");
const schemaPath = path.join(repoRoot, "schema", "graph.schema.json");
const graphPath = process.argv[2];

if (!graphPath) {
  console.error("usage: validate-schema <graph.json>");
  process.exit(2);
}

const schema = JSON.parse(readFileSync(schemaPath, "utf8"));
const graph = JSON.parse(readFileSync(graphPath, "utf8"));
const ajv = new Ajv2020({ allErrors: true, strict: true });
const validate = ajv.compile(schema);

if (validate(graph)) {
  console.log(`valid: ${graphPath}`);
} else {
  console.error(`invalid: ${graphPath}`);
  for (const error of validate.errors ?? []) {
    const loc = error.instancePath || "/";
    console.error(`  ${loc}: ${error.message}`);
  }
  process.exit(1);
}
