#!/usr/bin/env node
/**
 * Regenerate the bundled sample graphs in web/src/data from the Lean fixtures.
 *
 * Usage: pnpm --dir web bundle-fixtures [--no-build]
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "..");
const repoRoot = path.resolve(webDir, "..");
const extractorDir = path.join(repoRoot, "extractor");
const fixturesDir = path.join(repoRoot, "fixtures");
const examplesDir = path.join(repoRoot, "examples");
const outDir = path.join(webDir, "src", "data");
const publicDataDir = path.join(webDir, "public", "data");

const FIXTURES = [
  {
    target: "Sqrt2.irrational_sqrt_two",
    slug: "sqrt2_irrational",
    projectDir: examplesDir,
    extraArgs: ["--with-steps"],
  },
  {
    target: "Fixture.main_theorem",
    slug: "main_theorem",
    projectDir: fixturesDir,
    extraArgs: ["--with-steps"],
  },
  {
    target: "Fixture.sorry_theorem",
    slug: "sorry_theorem",
    projectDir: fixturesDir,
    extraArgs: ["--with-steps"],
  },
];

function childEnv() {
  const env = { ...process.env };
  const elanBin = process.env.HOME ? path.join(process.env.HOME, ".elan", "bin") : null;
  if (elanBin && !String(env.PATH ?? "").split(path.delimiter).includes(elanBin)) {
    env.PATH = [elanBin, env.PATH ?? ""].filter(Boolean).join(path.delimiter);
  }
  return env;
}

function run(cmd, args, options = {}) {
  const result = spawnSync(cmd, args, {
    cwd: options.cwd ?? repoRoot,
    env: childEnv(),
    stdio: options.capture ? ["ignore", "pipe", "pipe"] : "inherit",
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const detail = options.capture ? `\n${result.stdout ?? ""}\n${result.stderr ?? ""}` : "";
    throw new Error(`command failed (${result.status}): ${cmd} ${args.join(" ")}${detail}`);
  }
  return result;
}

const skipBuild = process.argv.includes("--no-build");
if (!skipBuild) {
  console.log("Building Lean extractor...");
  run("lake", ["build"], { cwd: extractorDir });
}

if (!existsSync(extractorDir)) {
  throw new Error(`extractor directory not found: ${extractorDir}`);
}
mkdirSync(outDir, { recursive: true });
mkdirSync(publicDataDir, { recursive: true });

for (const fixture of FIXTURES) {
  const outPath = path.join(outDir, `${fixture.slug}.json`);
  // lake exe resolves relative paths from the extractor directory.
  const relProject = path.relative(extractorDir, fixture.projectDir);
  run(
    "lake",
    [
      "exe",
      "proofzoom",
      relProject,
      fixture.target,
      ...fixture.extraArgs,
      "--out",
      outPath,
    ],
    { cwd: extractorDir },
  );
  const gzPath = path.join(publicDataDir, `${fixture.slug}.json.gz`);
  writeFileSync(gzPath, gzipSync(readFileSync(outPath), { level: 9 }));
  console.log(
    `bundled ${fixture.target} -> ${path.relative(repoRoot, outPath)} (+ ${path.relative(repoRoot, gzPath)})`,
  );
}
