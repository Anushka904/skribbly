import { log, error } from "node:console";
import process from "node:process";
import { readFile, stat } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const distDirectory = resolve(scriptDirectory, "../dist");
const manifestPath = join(distDirectory, ".vite", "manifest.json");
const MAX_INITIAL_JS_GZIP = 300 * 1024;
const MAX_INITIAL_CSS_GZIP = 100 * 1024;

async function fileExists(path) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

if (!(await fileExists(manifestPath))) {
  throw new Error("Vite build manifest is missing. Enable build.manifest before checking bundle budgets.");
}

const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
const entries = Object.entries(manifest);
const entry = entries.find(([, chunk]) => chunk.isEntry && chunk.src === "index.html")
  ?? entries.find(([, chunk]) => chunk.isEntry);

if (!entry) throw new Error("Could not find the Vite HTML entry in the build manifest.");

const visited = new Set();
const initialAssets = { js: new Set(), css: new Set() };

function collectChunk(key) {
  if (visited.has(key)) return;
  visited.add(key);
  const chunk = manifest[key];
  if (!chunk) throw new Error("Missing imported build chunk in manifest: " + key);
  if (chunk.file?.endsWith(".js")) initialAssets.js.add(chunk.file);
  for (const css of chunk.css ?? []) initialAssets.css.add(css);
  for (const importedKey of chunk.imports ?? []) collectChunk(importedKey);
}

collectChunk(entry[0]);

async function gzipTotal(files) {
  let total = 0;
  for (const file of files) {
    const absolutePath = resolve(distDirectory, file);
    if (!absolutePath.startsWith(distDirectory + sep)) {
      throw new Error("Build manifest asset escapes the distribution directory: " + file);
    }
    total += gzipSync(await readFile(absolutePath)).byteLength;
  }
  return total;
}

const jsBytes = await gzipTotal(initialAssets.js);
const cssBytes = await gzipTotal(initialAssets.css);
const kib = (bytes) => (bytes / 1024).toFixed(1) + " KiB";

log("Initial-load gzip budget");
console.log("JavaScript: " + kib(jsBytes) + " / 300 KiB");
console.log("CSS:        " + kib(cssBytes) + " / 100 KiB");
console.log("Lazy-loaded route chunks are not included in the initial-load totals.");

const violations = [];
if (jsBytes > MAX_INITIAL_JS_GZIP) violations.push("Initial JavaScript exceeds 300 KiB gzip.");
if (cssBytes > MAX_INITIAL_CSS_GZIP) violations.push("Initial CSS exceeds 100 KiB gzip.");
if (violations.length > 0) {
  error(violations.join("\n"));
  process.exitCode = 1;
}
