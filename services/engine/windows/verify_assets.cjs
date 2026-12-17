// Prove the extracted PE contains the actual Vite output, independently of the live source tree.
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { brotliDecompressSync } = require("node:zlib");

const [candidate, check] = process.argv.slice(2);
const cargo = path.resolve(__dirname, "../../../apps/desktop/src-tauri/target/release/build");
const desktop = fs.readFileSync(path.join(check, "unpacked", "omnitoolbox-desktop.exe"));
const hashes = JSON.parse(fs.readFileSync(path.join(candidate, "dist.json"), "utf8"));
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const assets = {};
for (const folder of fs.readdirSync(cargo).filter((f) => f.startsWith("omnitoolbox-desktop"))) {
  const base = path.join(cargo, folder);
  for (const file of fs.readdirSync(base, { recursive: true })) {
    if (path.basename(path.dirname(file)) !== "tauri-codegen-assets") continue;
    const block = fs.readFileSync(path.join(base, file));
    const offset = desktop.indexOf(block);
    if (offset < 0) continue; // Cargo may have cached several different builds.
    const embedded = desktop.subarray(offset, offset + block.length);
    const hash = digest(brotliDecompressSync(embedded));
    for (const [name, expected] of Object.entries(hashes)) {
      if (expected === hash && desktop.includes(Buffer.from(name))) {
        assets[name] = { offset, bytes: block.length, brotli_sha256: digest(embedded), sha256: hash };
      }
    }
  }
}
const missing = Object.keys(hashes).filter((file) => !assets[file]);
if (missing.length || !assets["index.html"]) throw Error("Unverified embedded assets: " + missing.join(", "));
fs.writeFileSync(path.join(check, "embedded.json"), JSON.stringify({ desktop: digest(desktop), assets }, null, 2));
console.log("Embedded assets verified:", Object.keys(assets).length);
