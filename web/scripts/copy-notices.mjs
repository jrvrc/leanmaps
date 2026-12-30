#!/usr/bin/env node
/**
 * Copy release notices and third-party license texts into web/dist after a
 * Vite production build.
 */
import { copyFileSync, cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "..");
const repoRoot = path.resolve(webDir, "..");
const distDir = path.join(webDir, "dist");

if (!existsSync(distDir)) {
  throw new Error(`dist directory not found: ${distDir}`);
}

const files = ["LICENSE", "THIRD_PARTY_NOTICES.md"];
for (const file of files) {
  const source = path.join(repoRoot, file);
  if (!existsSync(source)) throw new Error(`release notice not found: ${source}`);
  copyFileSync(source, path.join(distDir, file));
  console.log(`copied ${file} -> web/dist/${file}`);
}

const licensesSource = path.join(repoRoot, "LICENSES");
if (!existsSync(licensesSource)) {
  throw new Error(`LICENSES directory not found: ${licensesSource}`);
}
const licensesDest = path.join(distDir, "LICENSES");
rmSync(licensesDest, { recursive: true, force: true });
mkdirSync(path.dirname(licensesDest), { recursive: true });
cpSync(licensesSource, licensesDest, { recursive: true });
console.log("copied LICENSES/ -> web/dist/LICENSES/");
