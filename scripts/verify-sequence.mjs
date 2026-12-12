#!/usr/bin/env node
/**
 * imgSequence - zero-dependency sequence validator.
 *
 * Reads a sequence route's stage component, CSS module and real frame directory
 * and checks the invariants the img-sequence skill depends on:
 *
 *   - TOTAL_FRAMES / FRAME_DIR / START_FRAME / WARM_RADIUS / PREFETCH_RADIUS parse
 *   - the frame directory holds exactly TOTAL_FRAMES contiguous, zero-padded files
 *   - PHASES spans frame 1 to TOTAL_FRAMES, strictly increasing
 *   - the surface under the stack is dark (no white flash)
 *   - .frame has no opacity transition (no double exposure)
 *   - the decode gate, two cursors, rAF coalescing and slider semantics exist
 *
 * Exit 0 = the sequence cannot flash. Exit 1 = it can.
 *
 * Usage:
 *   node skills/img-sequence/scripts/verify-sequence.mjs
 *   node skills/img-sequence/scripts/verify-sequence.mjs --route src/app/scrapers/day-night
 *   node scripts/verify-sequence.mjs --root ../my-app --route src/app/scrapers/day-night
 */

import {
  closeSync,
  existsSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  statSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/* ------------------------------------------------------------------- inputs */

const argv = process.argv.slice(2);
const cliArg = (name, fallback) => {
  const inline = argv.find((item) => item.startsWith(`--${name}=`));
  if (inline) return inline.slice(name.length + 3);
  const index = argv.indexOf(`--${name}`);
  if (index !== -1 && argv[index + 1]) return argv[index + 1];
  return fallback;
};

const ROUTE_ARG = cliArg("route", "src/app/scrapers/day-night");
const ROOT_ARG = cliArg("root", null);
const HERE = dirname(fileURLToPath(import.meta.url));

const findRoot = (start) => {
  let dir = start;
  for (let depth = 0; depth < 16; depth += 1) {
    if (existsSync(join(dir, "public")) && existsSync(join(dir, "src"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
};

const ROOT = ROOT_ARG ? resolve(process.cwd(), ROOT_ARG) : findRoot(HERE);
if (!ROOT || !existsSync(join(ROOT, "public")) || !existsSync(join(ROOT, "src"))) {
  console.error("imgSequence: no project root found (needs a folder with public/ and src/).");
  console.error("Run this from inside the hosting project, or pass --root <path>.");
  process.exit(1);
}

const ROUTE = resolve(ROOT, ROUTE_ARG);
if (!existsSync(ROUTE) || !statSync(ROUTE).isDirectory()) {
  console.error(`imgSequence: route not found: ${relative(ROOT, ROUTE) || ROUTE}`);
  process.exit(1);
}

const SKIP = new Set(["page.tsx", "layout.tsx", "template.tsx", "loading.tsx", "error.tsx", "not-found.tsx"]);

const findStage = (dir) => {
  const files = readdirSync(dir).filter((name) => name.endsWith(".tsx") && !SKIP.has(name));
  for (const name of files.sort()) {
    const text = readFileSync(join(dir, name), "utf8");
    if (text.includes("TOTAL_FRAMES")) return { name, text };
  }
  return null;
};

const stage = findStage(ROUTE);
if (!stage) {
  console.error("imgSequence: no stage component with TOTAL_FRAMES in this route.");
  process.exit(1);
}

const STAGE = stage.name;
const stageText = stage.text;

const cssImport = stageText.match(/from\s+["']\.\/([^"']+\.module\.css)["']/);
const cssCandidates = readdirSync(ROUTE).filter((name) => name.endsWith(".module.css"));
const cssName = cssImport ? cssImport[1] : cssCandidates[0];
if (!cssName || !existsSync(join(ROUTE, cssName))) {
  console.error("imgSequence: no CSS module found for this route.");
  process.exit(1);
}
const cssText = readFileSync(join(ROUTE, cssName), "utf8");

/* ---------------------------------------------------------------- constants */

const constNumber = (source, name) => {
  const match = source.match(new RegExp(`const\\s+${name}\\s*=\\s*(-?\\d+(?:\\.\\d+)?)`));
  return match ? Number(match[1]) : null;
};

const constString = (source, name) => {
  const pattern = new RegExp("const\\s+" + name + "\\s*=\\s*[\"'`]([^\"'`]+)[\"'`]");
  const match = source.match(pattern);
  return match ? match[1] : null;
};

const TOTAL = constNumber(stageText, "TOTAL_FRAMES");
const FRAME_DIR = constString(stageText, "FRAME_DIR");
const START = constNumber(stageText, "START_FRAME");
const WARM = constNumber(stageText, "WARM_RADIUS");
const PREFETCH = constNumber(stageText, "PREFETCH_RADIUS");

const phases = [...stageText.matchAll(/\{\s*frame:\s*(\d+)\s*,\s*label:\s*"([^"]+)"\s*\}/g)].map(
  (match) => ({ frame: Number(match[1]), label: match[2] })
);

const padMatch = stageText.match(/padStart\(\s*(\d+)\s*,\s*["']0["']\s*\)/);
const padWidth = padMatch ? Number(padMatch[1]) : null;

const extMatch = stageText.match(/padStart\(\s*\d+\s*,\s*["']0["']\s*\)\}\.([a-z0-9]+)/i);
const declaredExt = extMatch ? `.${extMatch[1].toLowerCase()}` : null;

/* --------------------------------------------------------------- CSS blocks */

const blockOf = (css, selector) => {
  const start = css.indexOf(`${selector} {`);
  if (start === -1) return null;
  const open = css.indexOf("{", start);
  let depth = 0;
  for (let i = open; i < css.length; i += 1) {
    if (css[i] === "{") depth += 1;
    else if (css[i] === "}") {
      depth -= 1;
      if (depth === 0) return css.slice(open + 1, i);
    }
  }
  return null;
};

const declaration = (block, property) => {
  if (!block) return null;
  const match = block.match(new RegExp(`(?:^|[;\\s])${property}\\s*:\\s*([^;]+)`, "i"));
  return match ? match[1].trim() : null;
};

const parseColor = (value) => {
  if (!value) return null;
  const hex = value.match(/#([0-9a-f]{3,8})/i);
  if (hex) {
    let digits = hex[1];
    if (digits.length === 3 || digits.length === 4) {
      digits = digits.split("").map((part) => part + part).join("");
    }
    const r = parseInt(digits.slice(0, 2), 16);
    const g = parseInt(digits.slice(2, 4), 16);
    const b = parseInt(digits.slice(4, 6), 16);
    const alpha = digits.length >= 8 ? parseInt(digits.slice(6, 8), 16) / 255 : 1;
    return { r, g, b, alpha };
  }
  const rgb = value.match(/rgba?\(([^)]+)\)/i);
  if (rgb) {
    const parts = rgb[1].split(/[,\s/]+/).filter(Boolean).map(Number);
    if (parts.length >= 3 && parts.slice(0, 3).every((part) => Number.isFinite(part))) {
      return { r: parts[0], g: parts[1], b: parts[2], alpha: parts.length > 3 ? parts[3] : 1 };
    }
  }
  return null;
};

const isDark = (color) =>
  Boolean(color) && color.alpha > 0.5 && (0.299 * color.r + 0.587 * color.g + 0.114 * color.b) / 255 < 0.3;

/* ------------------------------------------------------------- image headers */

const readHead = (path, bytes = 4096) => {
  const fd = openSync(path, "r");
  try {
    const buffer = Buffer.alloc(bytes);
    const read = readSync(fd, buffer, 0, bytes, 0);
    return buffer.subarray(0, read);
  } finally {
    closeSync(fd);
  }
};

const pngSize = (buffer) =>
  buffer.length > 24 && buffer.toString("ascii", 12, 16) === "IHDR"
    ? { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) }
    : null;

const jpegSize = (buffer) => {
  let offset = 2;
  while (offset + 9 < buffer.length) {
    if (buffer[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = buffer[offset + 1];
    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    const length = buffer.readUInt16BE(offset + 2);
    const isSof = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (isSof) {
      return { height: buffer.readUInt16BE(offset + 5), width: buffer.readUInt16BE(offset + 7) };
    }
    offset += 2 + length;
  }
  return null;
};

const webpSize = (buffer) => {
  if (buffer.length < 30 || buffer.toString("ascii", 0, 4) !== "RIFF") return null;
  const kind = buffer.toString("ascii", 12, 16);
  if (kind === "VP8X") {
    return { width: 1 + buffer.readUIntLE(24, 3), height: 1 + buffer.readUIntLE(27, 3) };
  }
  if (kind === "VP8 ") {
    return { width: buffer.readUInt16LE(26) & 0x3fff, height: buffer.readUInt16LE(28) & 0x3fff };
  }
  if (kind === "VP8L") {
    return {
      width: 1 + (((buffer[22] & 0x3f) << 8) | buffer[21]),
      height: 1 + (((buffer[24] & 0x0f) << 10) | (buffer[23] << 2) | ((buffer[22] & 0xc0) >> 6)),
    };
  }
  return null;
};

const imageSize = (path, ext) => {
  try {
    const head = readHead(path);
    if (ext === ".png") return pngSize(head);
    if (ext === ".jpg" || ext === ".jpeg") return jpegSize(head);
    if (ext === ".webp") return webpSize(head);
  } catch {
    return null;
  }
  return null;
};

/* -------------------------------------------------------------- frame set */

const frameDirAbs = FRAME_DIR ? join(ROOT, "public", FRAME_DIR.replace(/^\/+/, "")) : null;
const frameDirExists = Boolean(frameDirAbs) && existsSync(frameDirAbs) && statSync(frameDirAbs).isDirectory();

const frameNames = frameDirExists
  ? readdirSync(frameDirAbs)
      .filter((name) => {
        try {
          return statSync(join(frameDirAbs, name)).isFile();
        } catch {
          return false;
        }
      })
      .sort()
  : [];

const extOf = (name) => name.slice(name.lastIndexOf(".")).toLowerCase();
const extensions = [...new Set(frameNames.map(extOf))];
const ext = declaredExt ?? extensions[0] ?? "";
const declaredPad = padWidth;
const filePad = frameNames.length
  ? Math.max(...frameNames.map((name) => (name.match(/^(\d+)/) ?? ["", ""])[1].length))
  : null;
const numbers = frameNames.map((name) => Number((name.match(/^(\d+)/) ?? [])[1])).filter(Number.isFinite);
const totalBytes = frameDirExists
  ? frameNames.reduce((sum, name) => sum + statSync(join(frameDirAbs, name)).size, 0)
  : 0;
const perFrameBytes = frameNames.length ? totalBytes / frameNames.length : 0;

const sizes = [];
if (frameDirExists) {
  for (const name of frameNames) {
    const size = imageSize(join(frameDirAbs, name), extOf(name));
    if (size && size.width && size.height) sizes.push(size);
  }
}
const uniqueSizes = [...new Set(sizes.map((size) => `${size.width}x${size.height}`))];

/* ----------------------------------------------------------------- checks */

const checks = [];
const check = (ok, label, detail = "") => checks.push({ ok: Boolean(ok), label, detail });
const note = (label, detail = "") => checks.push({ ok: true, note: true, label, detail });

check(Number.isFinite(TOTAL) && TOTAL > 1, "TOTAL_FRAMES parses and is > 1", TOTAL ?? "missing");
check(Boolean(FRAME_DIR) && FRAME_DIR.startsWith("/"), "FRAME_DIR is a public path", FRAME_DIR ?? "missing");
check(Number.isFinite(START) && START >= 1 && START <= TOTAL, "START_FRAME is inside the set", `${START} in 1..${TOTAL}`);
check(Number.isFinite(WARM) && WARM >= 0 && WARM <= 3, "WARM_RADIUS is bounded (<= 3)", WARM ?? "missing");
check(Number.isFinite(PREFETCH) && PREFETCH >= 0, "PREFETCH_RADIUS parses", PREFETCH ?? "missing");

check(phases.length >= 2, "PHASES names at least two moments", `${phases.length} moments`);
check(
  phases.every((phase, index) => index === 0 || phase.frame > phases[index - 1].frame),
  "PHASES frames are strictly increasing",
  phases.map((phase) => phase.frame).join(" < ")
);
check(phases.length >= 2 && phases[0].frame === 1, "PHASES starts at frame 1", phases[0] ? `frame ${phases[0].frame}` : "missing");
check(
  phases.length >= 2 && phases[phases.length - 1].frame === TOTAL,
  "PHASES ends at TOTAL_FRAMES",
  phases.length ? `frame ${phases[phases.length - 1].frame}` : "missing"
);

const has = (pattern) => pattern.test(stageText);

check(has(/dataset\.decoded/), "readiness is written on the element", "dataset.decoded");
check(has(/\.decode\(\)/), "onLoad awaits image.decode()");
check(has(/promoteDecodedLayer/), "a promoteDecodedLayer hand-off exists");
check(has(/queuedFrameRef/) && has(/requestAnimationFrame/), "commits coalesce through one rAF");
check(has(/cancelAnimationFrame/), "the pending rAF is cancelled on unmount");
check(has(/paintedFrame/) && has(/setPaintedFrame/), "two cursors: frame + paintedFrame");
check(/addWindow\(\s*paintedFrame\s*,\s*0\s*\)/.test(stageText), "the painted layer is always mounted", "addWindow(paintedFrame, 0)");
check(/addWindow\(\s*frame\s*,\s*WARM_RADIUS\s*\)/.test(stageText), "the sun's window uses WARM_RADIUS", "addWindow(frame, WARM_RADIUS)");
check(has(/fetchPriority/), "per-frame fetchPriority is set");
check(has(/decoding="async"/), 'frames declare decoding="async"');
check(has(/role="slider"/), 'the control is role="slider"');

const aria = ["aria-valuemin", "aria-valuemax", "aria-valuenow", "aria-valuetext"].filter((attribute) =>
  has(new RegExp(attribute))
);
check(aria.length === 4, "slider exposes aria-value*", aria.join(", ") || "none");

check(has(/setPointerCapture/) && has(/releasePointerCapture/), "pointer capture is held and released");
if (has(/data-no-scrub/)) {
  check(true, "the stage drag has an escape hatch", "[data-no-scrub]");
} else {
  note("no [data-no-scrub] escape", "fine when the stage is not draggable");
}

check(frameDirExists, "frame directory exists", FRAME_DIR ? `public${FRAME_DIR}` : "missing");
check(frameNames.length === TOTAL, "file count equals TOTAL_FRAMES", `${frameNames.length} files / ${TOTAL} frames`);
check(extensions.length === 1, "one extension per directory", extensions.join(", ") || "none");
check(
  !declaredExt || extensions.every((candidate) => candidate === declaredExt),
  "declared extension matches the files",
  `${declaredExt} vs ${extensions.join(", ") || "none"}`
);
check(
  Boolean(declaredPad) && filePad === declaredPad,
  "padding width matches the filenames",
  `padStart ${declaredPad} / files ${filePad}`
);

const expected = [];
for (let frame = 1; frame <= (TOTAL ?? 0); frame += 1) {
  expected.push(String(frame).padStart(declaredPad ?? 0, "0") + ext);
}
const actual = new Set(frameNames.map((name) => name.toLowerCase()));
const missing = expected.filter((name) => !actual.has(name.toLowerCase()));
const expectedSet = new Set(expected.map((name) => name.toLowerCase()));
const extra = frameNames.filter((name) => !expectedSet.has(name.toLowerCase()));

check(
  expected.length > 0 && missing.length === 0,
  "every frame 1..N exists",
  missing.length ? `missing ${missing.slice(0, 5).join(", ")}${missing.length > 5 ? " ..." : ""}` : `${expected.length} frames`
);
check(extra.length === 0, "no stray files in the set", extra.length ? extra.slice(0, 5).join(", ") : "none");

if (uniqueSizes.length === 1) {
  check(true, "frames share one pixel size", uniqueSizes[0]);
} else if (uniqueSizes.length > 1) {
  check(false, "frames share one pixel size", uniqueSizes.slice(0, 4).join(", "));
} else {
  note("pixel size not read", "header parse skipped");
}

note(
  "frame set weight",
  `${frameNames.length} files, ${(totalBytes / (1024 * 1024)).toFixed(1)} MB, ${(perFrameBytes / 1024).toFixed(0)} KB per frame`
);
if (perFrameBytes > 1024 * 1024) {
  note("heavy per-frame budget", "consider WebP/AVIF on the next export");
}

/* -------------------------------------------------------------------- CSS */

const pageBlock = blockOf(cssText, ".page");
const framesBlock = blockOf(cssText, ".frames");
const frameBlock = blockOf(cssText, ".frame");
const frameOnBlock = blockOf(cssText, ".frameOn");

check(Boolean(framesBlock), ".frames layer exists");
check(
  isDark(parseColor(declaration(framesBlock, "background"))),
  "the stack surface is dark",
  declaration(framesBlock, "background") ?? "unset"
);
check(
  isDark(parseColor(declaration(pageBlock, "background"))),
  "the page surface is dark",
  declaration(pageBlock, "background") ?? "unset"
);
check(Boolean(frameBlock), ".frame layer exists");
check(
  (declaration(frameBlock, "object-fit") ?? "") === "cover",
  ".frame is object-fit: cover",
  declaration(frameBlock, "object-fit") ?? "unset"
);
check(
  (declaration(frameBlock, "opacity") ?? "") === "0",
  ".frame rests at opacity 0",
  declaration(frameBlock, "opacity") ?? "unset"
);
check(
  declaration(frameBlock, "transition") === null,
  ".frame has no transition (hard cut)",
  declaration(frameBlock, "transition") ?? "none"
);
check(
  (declaration(frameOnBlock, "opacity") ?? "") === "1",
  ".frameOn paints at opacity 1",
  declaration(frameOnBlock, "opacity") ?? "unset"
);
check(/prefers-reduced-motion/.test(cssText), "reduced motion is honoured");

/* ----------------------------------------------------------------- report */

const routeLabel = relative(ROOT, ROUTE).replace(/\\/g, "/") || ".";
const first = numbers.length ? Math.min(...numbers) : null;
const last = numbers.length ? Math.max(...numbers) : null;
const range =
  first !== null && last !== null
    ? `${String(first).padStart(filePad ?? 0, "0")}-${String(last).padStart(filePad ?? 0, "0")}`
    : "n/a";

console.log("");
console.log("imgSequence - sequence validator");
console.log(`  route    ${routeLabel}`);
console.log(`  stage    ${STAGE}`);
console.log(`  styles   ${cssName}`);
console.log(
  `  frames   ${frameNames.length} files, ${(totalBytes / (1024 * 1024)).toFixed(1)} MB, ${ext || "?"}, ${range}`
);
console.log("");

for (const item of checks) {
  const status = item.note ? "INFO" : item.ok ? " OK " : "FAIL";
  console.log(`  ${status}  ${item.label}${item.detail ? `  (${item.detail})` : ""}`);
}

const failures = checks.filter((item) => !item.ok).length;
const passed = checks.filter((item) => !item.note).length;

console.log("");
if (failures > 0) {
  console.log(`imgSequence: ${failures} of ${passed} checks failed - this sequence can flash.`);
  process.exitCode = 1;
} else {
  console.log(`imgSequence: ${passed} checks passed - the viewport is never empty.`);
}



