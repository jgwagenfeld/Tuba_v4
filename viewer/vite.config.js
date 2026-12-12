import { spawn, spawnSync } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { defineConfig } from "vite";

const PUBLIC_DIR = "public";
const LICENSE_FILES = ["font-notices.txt", "OFL-1.1.txt"];

function collectSourceFiles(dir, prefix = "") {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectSourceFiles(full, rel));
    } else if (/\.(js|css)$/.test(entry.name)) {
      files.push(rel);
    }
  }
  return files;
}

function viewerIdentity() {
  const hash = createHash("sha256");
  for (const name of collectSourceFiles("src").sort()) {
    hash.update(name).update(readFileSync(join("src", name), "utf8").replace(/\r\n/g, "\n"));
  }
  hash.update(readFileSync("index.html", "utf8").replace(/\r\n/g, "\n"));
  return hash.digest("hex");
}

// A bundle is any public/ subdirectory that carries a scene.json. Listing them
// here means the viewer's example dropdown reflects what is actually on disk -
// drop in a new example folder and it appears, no code change.
function listBundles() {
  return readdirSync(PUBLIC_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(PUBLIC_DIR, entry.name, "scene.json")))
    .map((entry) => entry.name)
    .sort();
}

const REPO_ROOT = join(process.cwd(), "..");
// Shot on demand into .build/, never committed: the Pages build photographs
// the bundles it produces, and dev photographs the bundles already sitting in
// public/. Solving a review costs ~48s, which is why the published images used
// to be baked by hand - but dev is not solving anything, it is screenshotting
// what is already built, and that is about a second each.
const THUMBNAIL_DIR = join(REPO_ROOT, ".build", "gallery-thumbnails");
const SHOOTER = join(REPO_ROOT, "viewer", "scripts", "gallery-thumbnails.mjs");

// The published gallery describes each review by the engineering question it
// answers, with a summary, an evidence badge and a thumbnail. That catalog is
// built by scripts/official_gallery.py and, until now, only ever existed on the
// Pages build - so everyone working locally saw bare title chips and the copy
// nobody could see drifted unnoticed. The dev server asks the same module.
let cachedCatalog;
const python = process.env.TUBA_BUILD_PYTHON || [
    join(REPO_ROOT, ".venv", "Scripts", "python.exe"),
    join(REPO_ROOT, ".venv", "bin", "python"),
    process.platform === "win32" ? "python" : "python3"
  ].find((candidate) => !candidate.includes("venv") || existsSync(candidate));
function officialCatalog() {
  if (cachedCatalog !== undefined) return cachedCatalog;
  const run = spawnSync(python, ["-m", "scripts.official_gallery"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    timeout: 30_000
  });
  try {
    cachedCatalog = new Map(JSON.parse(run.stdout).map((entry) => [entry.id, entry]));
  } catch {
    // Dev must still start without a working Python environment; the gallery
    // falls back to the bare id list it used to show.
    cachedCatalog = null;
  }
  return cachedCatalog;
}

let shootInFlight = null;
// An id that fails to shoot is not retried on every request. The dev-only mesh
// review renders no objects, so its shot never succeeds, and a missing card
// image is a lesser problem than a server that never answers.
const thumbnailFailures = new Set();
function shootMissingThumbnails() {
  if (shootInFlight) return shootInFlight;
  const catalog = officialCatalog();
  const wanted = [...(catalog?.keys() ?? [])].filter(
    (id) => !existsSync(join(THUMBNAIL_DIR, `${id}.png`)) && !thumbnailFailures.has(id)
  );
  if (wanted.length === 0) return Promise.resolve();
  mkdirSync(THUMBNAIL_DIR, { recursive: true });
  shootInFlight = new Promise((resolve) => {
    // Spawn, never spawnSync: a browser launch must not hold the dev server's
    // event loop, or every other request stalls behind it.
    const child = spawn(process.execPath, [SHOOTER, THUMBNAIL_DIR, ...wanted], {
      cwd: join(REPO_ROOT, "viewer"),
      stdio: ["ignore", "ignore", "pipe"]
    });
    const timer = setTimeout(() => child.kill(), 180_000);
    let stderr = "";
    child.stderr?.on("data", (chunk) => { stderr += chunk; });
    child.on("exit", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        for (const id of wanted) {
          if (!existsSync(join(THUMBNAIL_DIR, `${id}.png`))) thumbnailFailures.add(id);
        }
        console.warn("[tuba] gallery thumbnails unavailable:", stderr.trim());
      }
      resolve();
    });
  }).finally(() => {
    shootInFlight = null;
  });
  return shootInFlight;
}

function bundleManifest() {
  let profiles;
  let building = false;
  function profilePayload() {
    if (profiles !== undefined) return profiles;
    const run = spawnSync(python, [join(REPO_ROOT, "scripts", "build_profile_catalog.py")], {
      cwd: REPO_ROOT, encoding: "utf8", timeout: 30_000
    });
    if (run.status !== 0) throw new Error(`Profile catalog build failed: ${run.error?.message ?? run.stderr}`);
    profiles = run.stdout;
    return profiles;
  }
  // An id with no catalog entry (a scratch bundle, a fixture) stays a plain
  // string: normalizeCatalog turns that into a title-only card.
  const payload = () => {
    const catalog = officialCatalog();
    return JSON.stringify(listBundles().map((id) => catalog?.get(id) ?? id));
  };
  return {
    name: "tuba-bundle-manifest",
    configResolved(config) { building = config.command === "build"; },
    transformIndexHtml(html) {
      if (building) html = html.replace('<meta charset="utf-8" />', `<meta charset="utf-8" />\n    <meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; worker-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'" />`);
      return html.replace(/\r\n/g, "\n");
    },
    configureServer(server) {
      // Browsing uses the built catalogue in every host. Regenerate it with
      // npm run build when the Python section tables change.
      const profileCatalog = readFileSync(join(REPO_ROOT, "tuba", "visualization", "_viewer", "profiles.json"));
      server.middlewares.use("/profiles.json", (_request, response) => {
        response.setHeader("content-type", "application/json");
        response.end(profileCatalog);
      });
      server.middlewares.use("/bundles.json", (_request, response) => {
        response.setHeader("content-type", "application/json");
        response.end(payload());
      });
      // Thumbnails are produced by the Pages build now, not committed, so this
      // serves whatever a local shoot has left behind and 404s otherwise - the
      // card drops its image rather than showing a broken one. To see the real
      // pictures locally, run the shooter:
      //   node viewer/scripts/gallery-thumbnails.mjs .build/gallery-thumbnails <id>
      server.middlewares.use("/gallery", (request, response, next) => {
        const name = (request.url ?? "").split("?")[0].replace(/^\//, "");
        if (!/^[\w.-]+\.png$/.test(name)) return next();
        const file = join(THUMBNAIL_DIR, name);
        if (!existsSync(file)) {
          // Shoot in the background - one batch for the whole gallery rather
          // than a browser launch per card - and let this request fall through
          // so the card drops its image instead of every request waiting on a
          // browser launch.
          void shootMissingThumbnails();
          return next();
        }
        response.setHeader("content-type", "image/png");
        createReadStream(file).pipe(response);
      });
    },
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "bundles.json", source: "[]" });
      this.emitFile({ type: "asset", fileName: "profiles.json", source: profilePayload() });
      this.emitFile({
        type: "asset",
        fileName: "favicon.svg",
        source: readFileSync(join(PUBLIC_DIR, "favicon.svg"))
      });
      for (const fileName of LICENSE_FILES) {
        this.emitFile({
          type: "asset",
          fileName: `licenses/${fileName}`,
          source: readFileSync(join(PUBLIC_DIR, "licenses", fileName))
        });
      }
    }
  };
}

function browserRuntime() {
  let payload;
  const runtimeDir = join(REPO_ROOT, ".build", "pyodide");
  let runtimeReady = false;
  function runtimeAssets() {
    if (!runtimeReady) {
      const result = spawnSync(python, [join(REPO_ROOT, "scripts", "build_browser_runtime.py"), "--pyodide-output", runtimeDir], { encoding: "utf8", timeout: 300_000 });
      if (result.status !== 0) throw new Error(`Pyodide runtime build failed: ${result.error?.message ?? result.stderr}`);
      runtimeReady = true;
    }
    const manifest = JSON.parse(readFileSync(join(runtimeDir, "runtime-manifest.json"), "utf8"));
    return [...Object.keys(manifest.sha256), "runtime-manifest.json"];
  }
  function archive() {
    const result = spawnSync(python, [join(REPO_ROOT, "scripts", "build_browser_runtime.py")], { maxBuffer: 16 * 1024 * 1024 });
    if (result.status !== 0) throw new Error(`Browser runtime build failed: ${result.stderr}`);
    return result.stdout;
  }
  return {
    name: "tuba-browser-runtime",
    // Read the source archive's input list before Vite clears the output directory.
    buildStart() { payload = archive(); runtimeAssets(); },
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "tuba-browser.zip", source: payload });
      for (const name of runtimeAssets()) {
        this.emitFile({ type: "asset", fileName: `pyodide/${name}`, source: readFileSync(join(runtimeDir, name)) });
      }
    },
    configureServer(server) {
      server.middlewares.use("/pyodide", (request, response, next) => {
        const name = (request.url ?? "").split("?")[0].replace(/^\//, "");
        if (!runtimeAssets().includes(name)) return next();
        response.setHeader("content-type", name.endsWith(".wasm") ? "application/wasm" : name.endsWith(".mjs") || name.endsWith(".js") ? "text/javascript" : "application/octet-stream");
        createReadStream(join(runtimeDir, name)).pipe(response);
      });
      server.middlewares.use("/tuba-browser.zip", (_request, response) => {
        response.setHeader("content-type", "application/zip");
        response.end(archive());
      });
    }
  };
}

export default defineConfig(({ command }) => ({
  root: ".",
  base: "./",
  publicDir: command === "serve" ? PUBLIC_DIR : false,
  plugins: [bundleManifest(), browserRuntime()],
  define: { __TUBA_VIEWER_BUILD__: JSON.stringify(`sha256:${viewerIdentity()}`) },
  worker: { format: "es" },
  build: {
    outDir: "../tuba/visualization/_viewer",
    emptyOutDir: true,
    sourcemap: false,
    chunkSizeWarningLimit: 1024,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("node_modules/three") || id.includes("node_modules\\three")) {
            return "three";
          }
        }
      }
    }
  },
  server: {
    host: "0.0.0.0",
    port: 5173
  },
  preview: {
    host: "0.0.0.0",
    port: 4173
  }
}));
