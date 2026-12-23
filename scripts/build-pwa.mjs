import { createHash } from "node:crypto";
import { copyFile, readdir, readFile, writeFile } from "node:fs/promises";
import { build } from "vite";

const base = process.env.PWA_BASE || "/";
if (!/^\/(?:[\w-]+\/)*$/.test(base)) throw Error("Use a path like / or /kikkipdf/ for PWA_BASE.");
const outDir = "dist-pwa";
await build({ mode: "pwa", base, build: { outDir } });

for (const [source, target] of [
  ["pwa/manifest.webmanifest", "manifest.webmanifest"],
  ["src-tauri/icons/ios/AppIcon-60x60@3x.png", "apple-touch-icon.png"],
  ["src-tauri/icons/android/mipmap-xxxhdpi/ic_launcher.png", "icon-192.png"],
  ["src-tauri/icons/icon.png", "icon-512.png"],
]) await copyFile(source, outDir + "/" + target);

const html = await readFile(outDir + "/index.html", "utf8");
await writeFile(outDir + "/index.html", html.replace("initial-scale=1.0", "initial-scale=1.0, viewport-fit=cover").replace("</head>", `
  <meta name="theme-color" content="#078c7f">
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-title" content="Kikki PDF">
  <link rel="apple-touch-icon" href="./apple-touch-icon.png">
  <link rel="manifest" href="./manifest.webmanifest">
</head>`));

const worker = await readFile("pwa/service-worker.js", "utf8");
const hash = createHash("sha256").update(worker);
const files = [];
for (const entry of await readdir(outDir, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile() || entry.name.startsWith(".")) continue;
  const path = (entry.parentPath + "/" + entry.name).replaceAll("\\", "/");
  files.push(path.slice(outDir.length + 1));
}
files.sort();
for (const file of files) hash.update(file).update(await readFile(outDir + "/" + file));
const id = hash.digest("hex");
await writeFile(outDir + "/sw.js",
  `const BUILD_ID = "${id}";\nconst FILES = ${JSON.stringify(files)};\n` + worker);
