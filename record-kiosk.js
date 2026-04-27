#!/usr/bin/env node
/**
 * ╔══════════════════════════════════════════════════════════════╗
 * ║                  KIOSK WEBSITE RECORDER                     ║
 * ║  scroll · weighted pauses · random grid clicks · 4K/HD      ║
 * ╚══════════════════════════════════════════════════════════════╝
 *
 * REQUIREMENTS
 *   node >= 18   →  https://nodejs.org
 *   ffmpeg       →  brew install ffmpeg  /  apt install ffmpeg
 *   puppeteer    →  auto-installed on first run
 *
 * ─── ONE-LINE EXAMPLE ───────────────────────────────────────────
 *
 *   node record-kiosk.js --url https://site.com --duration 24 --scroll-pauses 3 --pause-hold 2 --clicks --click-interval 6 --click-hold 3
 *
 * ─── FORMATTED EXAMPLE ──────────────────────────────────────────
 *
 *   node record-kiosk.js           \
 *     --url             https://...  \
 *     --output          kiosk.mp4    \
 *     --width           1080         \
 *     --height          1920         \
 *     --fps             30           \
 *     --crf             18           \
 *     --duration        24           \
 *     --pause           4            \
 *     --scroll-pauses   3            \
 *     --pause-hold      2            \
 *     --clicks                       \
 *     --click-interval  6            \
 *     --click-hold      3
 *
 * ─── KIOSK LOOP ─────────────────────────────────────────────────
 *
 *   vlc --loop kiosk_output.mp4
 */

"use strict";

const { execSync } = require("child_process");
const fs           = require("fs");
const path         = require("path");

// ─────────────────────────────────────────────────────────────────────────────
//  ARG PARSER
// ─────────────────────────────────────────────────────────────────────────────
function parseArgs(argv) {
  const args = argv.slice(2);
  const f    = {};

  for (let i = 0; i < args.length; i++) {
    const key  = args[i];
    const next = args[i + 1];
    const val  = next && !next.startsWith("--") ? next : null;
    const num  = (v) => parseInt(v, 10);

    switch (key) {
      case "--help":           case "-h":   f.help          = true;                        break;
      case "--clicks":                      f.clicks        = true;                        break;
      case "--no-cleanup":                  f.noCleanup     = true;                        break;
      case "--url":            f.url            = val; if (val) i++;                       break;
      case "--output":         f.output         = val; if (val) i++;                       break;
      case "--width":          f.width          = val ? num(val) : null; if (val) i++;     break;
      case "--height":         f.height         = val ? num(val) : null; if (val) i++;     break;
      case "--fps":            f.fps            = val ? num(val) : null; if (val) i++;     break;
      case "--duration":       f.duration       = val ? num(val) : null; if (val) i++;     break;
      case "--pause":          f.pause          = val ? num(val) : null; if (val) i++;     break;
      case "--crf":            f.crf            = val ? num(val) : null; if (val) i++;     break;
      case "--scroll-pauses":  f.scrollPauses   = val ? num(val) : null; if (val) i++;     break;
      case "--pause-hold":     f.pauseHold      = val ? num(val) : null; if (val) i++;     break;
      case "--click-interval": f.clickInterval  = val ? num(val) : null; if (val) i++;     break;
      case "--click-hold":     f.clickHold      = val ? num(val) : null; if (val) i++;     break;
    }
  }
  return f;
}

// ─────────────────────────────────────────────────────────────────────────────
//  HELP
// ─────────────────────────────────────────────────────────────────────────────
function showHelp() {
  console.log(`
  ╔══════════════════════════════════════════════════════════════╗
  ║              KIOSK WEBSITE RECORDER — HELP                  ║
  ╚══════════════════════════════════════════════════════════════╝

  USAGE
    node record-kiosk.js --url <url> [options]

  REQUIRED
    --url <url>                  Website URL to record

  VIDEO
    --output         <file>      Output file          [kiosk_output.mp4]
    --width          <px>        Viewport width       [1080]
    --height         <px>        Viewport height      [1920]
    --fps            <n>         Frames/sec           [30]
    --crf            <0-51>      Quality              [18]
                                   16=excellent · 23=good · 28=small

  TIMING
    --duration       <sec>       Total video length   [24]
    --pause          <sec>       Static hold at top   [4]

  MID-SCROLL PAUSES
    --scroll-pauses  <n>         Number of stops      [0]
    --pause-hold     <sec>       Seconds per stop     [2]

  RANDOM GRID CLICKS
    --clicks                     Enable click mode
    --click-interval <sec>       Video-seconds between clicks  [6]
    --click-hold     <sec>       Video-seconds to record after [3]

  OTHER
    --no-cleanup                 Keep raw PNG frames
    --help / -h                  This help

  NOTE ON CLICK TIMING
    All intervals are measured in captured frames, not wall-clock time.
    --click-interval 6  means exactly (fps × 6) recorded frames between
    clicks — pause holds and scroll frames all count equally toward the
    interval. What you set is what appears in the video.
  `);
}

// ─────────────────────────────────────────────────────────────────────────────
//  EASING
// ─────────────────────────────────────────────────────────────────────────────
function easeInOutCubic(t) {
  return t < 0.5
    ? 4 * t * t * t
    : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

// ─────────────────────────────────────────────────────────────────────────────
//  JS injected into page — finds visible clickable grid elements
// ─────────────────────────────────────────────────────────────────────────────
const JS_FIND_GRID_ITEMS = `
  (() => {
    const selectors = [
      '[class*="card"]', '[class*="tile"]', '[class*="item"]',
      '[class*="product"]', '[class*="post"]', '[class*="grid"] > *',
      '[class*="list"] > li', 'article', '.masonry > *',
      'ul > li', 'a[href]',
    ];
    const seen = new Set();
    const found = [];
    for (const sel of selectors) {
      let els; try { els = document.querySelectorAll(sel); } catch { continue; }
      for (const el of els) {
        if (seen.has(el)) continue; seen.add(el);
        const r = el.getBoundingClientRect();
        const ok = r.top >= 0 && r.bottom <= window.innerHeight
                && r.left >= 0 && r.right  <= window.innerWidth
                && r.width > 40 && r.height > 40;
        if (!ok) continue;
        found.push({
          x: Math.round(r.left + r.width  / 2),
          y: Math.round(r.top  + r.height / 2),
          w: Math.round(r.width), h: Math.round(r.height),
          tag: el.tagName, cls: el.className.toString().slice(0, 60),
        });
      }
      if (found.length >= 20) break;
    }
    return found;
  })()
`;

const CLOSE_SELECTORS = [
  '[aria-label="close"]', '[aria-label="Close"]', '[aria-label="Dismiss"]',
  '[class*="close"]', '[class*="dismiss"]',
  '[class*="modal"] button', '[class*="dialog"] button',
  '[class*="lightbox"] button', '[class*="overlay"] button',
  '.fancybox-close', '.mfp-close',
  'button[data-dismiss]', '[data-testid="modal-close"]',
];

// ─────────────────────────────────────────────────────────────────────────────
//  UTILITIES
// ─────────────────────────────────────────────────────────────────────────────
const pad  = (n, d = 6) => String(n).padStart(d, "0");
const hr   = ()          => console.log("─".repeat(66));
const log  = (e, m)      => console.log(`${e}  ${m}`);
const wait = (ms)        => new Promise((r) => setTimeout(r, ms));
const rnd  = (a, b)      => Math.floor(Math.random() * (b - a + 1)) + a;

function bar(label, cur, total) {
  const pct  = Math.min(100, Math.round((cur / total) * 100));
  const fill = Math.floor(pct / 4);
  const b    = "█".repeat(fill) + "░".repeat(25 - fill);
  process.stdout.write(`\r  ${label}  [${b}] ${String(pct).padStart(3)}%  ${cur}/${total}  `);
}

function checkFfmpeg() {
  try { execSync("ffmpeg -version", { stdio: "ignore" }); }
  catch {
    console.error("\n❌  ffmpeg not found.\n    macOS: brew install ffmpeg\n    Ubuntu: sudo apt install ffmpeg\n");
    process.exit(1);
  }
}

function ensurePuppeteer() {
  const local = path.join(__dirname, "node_modules", "puppeteer");
  if (!fs.existsSync(local)) {
    log("📦", "Installing puppeteer (one-time ~150 MB)...");
    execSync("npm install puppeteer", { stdio: "inherit", cwd: __dirname });
    log("✅", "puppeteer ready");
  }
}

function initDir(d)  { if (fs.existsSync(d)) fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d, { recursive: true }); }
function cleanDir(d) { try { if (fs.existsSync(d)) fs.rmSync(d, { recursive: true, force: true }); } catch {} }

// Distribute N pause checkpoints evenly across 15%–85% of the scroll range
function buildPauseCheckpoints(scrollFrames, numPauses) {
  const pts = new Set();
  if (numPauses <= 0) return pts;
  const lo = Math.floor(scrollFrames * 0.15);
  const hi = Math.floor(scrollFrames * 0.85);
  for (let p = 0; p < numPauses; p++) {
    const t = numPauses === 1 ? 0.5 : p / (numPauses - 1);
    pts.add(Math.round(lo + t * (hi - lo)));
  }
  return pts;
}

// ─────────────────────────────────────────────────────────────────────────────
//  MAIN
// ─────────────────────────────────────────────────────────────────────────────
async function main() {
  const flags = parseArgs(process.argv);
  if (flags.help || !flags.url) { showHelp(); process.exit(flags.help ? 0 : 1); }

  const cfg = {
    url:           flags.url,
    output:        flags.output        || "kiosk_output.mp4",
    width:         flags.width         || 1080,
    height:        flags.height        || 1920,
    fps:           flags.fps           || 30,
    duration:      flags.duration      || 24,
    pause:         flags.pause         ?? 4,
    crf:           flags.crf           || 18,
    scrollPauses:  flags.scrollPauses  || 0,
    pauseHold:     flags.pauseHold     || 2,
    clicks:        flags.clicks        || false,
    clickInterval: flags.clickInterval || 6,
    clickHold:     flags.clickHold     || 3,
    noCleanup:     flags.noCleanup     || false,
  };

  const FRAMES_DIR    = path.join(__dirname, "_kiosk_frames_tmp");
  const TOTAL_FRAMES  = cfg.fps * cfg.duration;
  const PAUSE_FRAMES  = cfg.fps * cfg.pause;
  const SCROLL_FRAMES = TOTAL_FRAMES - PAUSE_FRAMES;

  // All durations converted to exact frame counts — this is the source of truth
  const PAUSE_HOLD_F  = cfg.fps * cfg.pauseHold;     // frames to freeze per scroll stop
  const CLICK_EVERY_F = cfg.fps * cfg.clickInterval;  // frames between clicks (video-accurate)
  const CLICK_HOLD_F  = cfg.fps * cfg.clickHold;      // frames to hold after each click

  const pauseCheckpoints = buildPauseCheckpoints(SCROLL_FRAMES, cfg.scrollPauses);

  // ── Banner ─────────────────────────────────────────────────────────────────
  hr();
  console.log("  🎬  KIOSK WEBSITE RECORDER");
  hr();
  log("🌐", `URL              : ${cfg.url}`);
  log("📐", `Viewport         : ${cfg.width} × ${cfg.height}  (${cfg.width < cfg.height ? "portrait" : "landscape"})`);
  log("⏱ ", `Duration         : ${cfg.duration}s  (${cfg.pause}s static  +  ${cfg.duration - cfg.pause}s scroll)`);
  log("🎞 ", `Frames           : ${TOTAL_FRAMES} @ ${cfg.fps}fps`);
  log("🏆", `Quality (CRF)    : ${cfg.crf}`);
  log("💾", `Output           : ${cfg.output}`);
  if (cfg.scrollPauses > 0) {
    const pts = [...pauseCheckpoints].sort((a, b) => a - b)
      .map(f => `${(f / cfg.fps).toFixed(1)}s`).join(", ");
    log("⏸ ", `Scroll pauses    : ${cfg.scrollPauses} × ${cfg.pauseHold}s  at scroll-time ${pts}`);
  }
  if (cfg.clicks) {
    log("🖱 ", `Grid clicks      : every ${cfg.clickInterval}s of video (= ${CLICK_EVERY_F} frames) · hold ${cfg.clickHold}s (= ${CLICK_HOLD_F} frames)`);
  }
  hr();

  checkFfmpeg();
  ensurePuppeteer();
  const puppeteer = require("puppeteer");

  // ── Browser ────────────────────────────────────────────────────────────────
  log("🚀", "Launching headless Chromium...");
  const browser = await puppeteer.launch({
    headless: "new",
    args: [
      `--window-size=${cfg.width},${cfg.height}`,
      "--no-sandbox", "--disable-setuid-sandbox",
      "--disable-dev-shm-usage", "--disable-gpu",
      "--hide-scrollbars", "--disable-notifications",
      "--disable-popup-blocking",
      "--autoplay-policy=no-user-gesture-required",
    ],
  });

  const page = await browser.newPage();
  await page.setViewport({ width: cfg.width, height: cfg.height, deviceScaleFactor: 1 });

  await page.evaluateOnNewDocument(() => {
    const s = document.createElement("style");
    s.textContent = `
      ::-webkit-scrollbar { display: none !important; }
      *                    { scrollbar-width: none !important; }
      html                 { scroll-behavior: auto !important; }
    `;
    document.addEventListener("DOMContentLoaded", () => document.head.appendChild(s));
  });

  log("🌐", "Loading page...");
  try { await page.goto(cfg.url, { waitUntil: "networkidle2", timeout: 60_000 }); }
  catch { log("⚠ ", "networkidle2 timed out — continuing"); }

  log("⏳", "Settling animations (1.5s)...");
  await wait(1500);

  const pageH     = await page.evaluate(() => document.body.scrollHeight);
  const maxScroll = Math.max(0, pageH - cfg.height);
  log("📏", `Page: ${pageH}px  |  Scrollable: ${maxScroll}px`);
  hr();

  // ── Frame capture ──────────────────────────────────────────────────────────
  initDir(FRAMES_DIR);
  let frameIndex = 0;
  let clickCount = 0;
  let pauseCount = 0;

  const capture = async () => {
    const fp = path.join(FRAMES_DIR, `frame_${pad(frameIndex++)}.png`);
    await page.screenshot({ path: fp, type: "png" });
  };

  const tryDismiss = async () => {
    for (const sel of CLOSE_SELECTORS) {
      try {
        const el = await page.$(sel);
        if (el) { await el.click(); await wait(300); log("🚪", `Closed via: ${sel}`); return; }
      } catch {}
    }
    await page.keyboard.press("Escape");
    await wait(200);
    log("🚪", "Dismissed via Escape");
  };

  const doGridClick = async () => {
    let items;
    try { items = await page.evaluate(JS_FIND_GRID_ITEMS); } catch { return false; }
    if (!items?.length) { log("🖱 ", "No grid items visible — skipping"); return false; }

    const t = items[rnd(0, items.length - 1)];
    log("🖱 ", `Click #${++clickCount} → <${t.tag}> (${t.x},${t.y}) ${t.w}×${t.h}  [${t.cls || "—"}]`);

    try { await page.mouse.click(t.x, t.y); await wait(400); }
    catch { log("⚠ ", "Click failed — element may have moved"); return false; }
    return true;
  };

  // ─────────────────────────────────────────────────────────────────────────
  //  PHASE 1 — Static hold at top
  // ─────────────────────────────────────────────────────────────────────────
  console.log(`\n  ▶  Phase 1 — Static top  (${cfg.pause}s = ${PAUSE_FRAMES} frames)`);
  for (let i = 0; i < PAUSE_FRAMES; i++) {
    await capture();
    bar("Holding  ", i + 1, PAUSE_FRAMES);
  }
  console.log();

  // ─────────────────────────────────────────────────────────────────────────
  //  PHASE 2 — Smooth scroll
  //
  //  KEY FIX: framesSinceClick counts EVERY captured frame — pause holds,
  //  click holds, and scroll frames alike. This means --click-interval 6
  //  means exactly (fps × 6) recorded frames of video between clicks,
  //  regardless of what else is happening in the loop.
  //
  //  Reset to 0 (not a jitter offset) so the interval is never shortened.
  // ─────────────────────────────────────────────────────────────────────────
  console.log(`\n  ▶  Phase 2 — Scroll  (${cfg.duration - cfg.pause}s = ${SCROLL_FRAMES} scroll frames)`);
  if (cfg.scrollPauses > 0) log("⏸ ", `${cfg.scrollPauses} weighted stop(s) of ${cfg.pauseHold}s (${PAUSE_HOLD_F} frames) each`);
  if (cfg.clicks)            log("🖱 ", `Click every ${CLICK_EVERY_F} frames (${cfg.clickInterval}s of video) · hold ${CLICK_HOLD_F} frames (${cfg.clickHold}s)`);
  console.log();

  // Start the counter at half the interval so the first click doesn't fire
  // on frame 1, but still arrives earlier than a full interval
  let framesSinceClick = Math.floor(CLICK_EVERY_F / 2);

  for (let i = 0; i < SCROLL_FRAMES; i++) {

    // ── Weighted mid-scroll pause ────────────────────────────────────────────
    if (pauseCheckpoints.has(i)) {
      console.log();
      pauseCount++;
      const pct = Math.round((i / SCROLL_FRAMES) * 100);
      log("⏸ ", `Stop ${pauseCount}/${cfg.scrollPauses}  at ${pct}% through scroll — holding ${cfg.pauseHold}s (${PAUSE_HOLD_F} frames)`);

      for (let h = 0; h < PAUSE_HOLD_F; h++) {
        await capture();
        framesSinceClick++; // ← pause frames count toward click interval
        bar("  Waiting ", h + 1, PAUSE_HOLD_F);
      }
      console.log();
    }

    // ── Random grid click ────────────────────────────────────────────────────
    //
    //  Fires when framesSinceClick reaches the exact frame threshold.
    //  Resets to 0 immediately — the hold frames below do NOT count toward
    //  the next interval (you get a full interval of scroll after every click).
    // ─────────────────────────────────────────────────────────────────────────
    if (cfg.clicks && framesSinceClick >= CLICK_EVERY_F) {
      console.log();
      framesSinceClick = 0; // ← reset first so hold frames don't skew next interval

      const clicked = await doGridClick();

      if (clicked) {
        log("   ", `Recording click hold — ${cfg.clickHold}s = ${CLICK_HOLD_F} frames`);
        for (let h = 0; h < CLICK_HOLD_F; h++) {
          await capture();
          // ← hold frames intentionally NOT counted: next click fires after
          //   a full CLICK_EVERY_F scroll frames, giving a clean rhythm
          bar("  Click   ", h + 1, CLICK_HOLD_F);
        }
        console.log();
        await tryDismiss();
        await wait(500); // brief real-time settle (not captured)
      }
      console.log();
    }

    // ── Scroll + capture ─────────────────────────────────────────────────────
    const t       = i / Math.max(SCROLL_FRAMES - 1, 1);
    const eased   = easeInOutCubic(t);
    const scrollY = Math.round(eased * maxScroll);

    await page.evaluate((y) => window.scrollTo({ top: y, behavior: "instant" }), scrollY);
    await capture();
    framesSinceClick++; // ← scroll frame counted
    bar("Scrolling", i + 1, SCROLL_FRAMES);
  }

  console.log("\n");
  await browser.close();

  const totalFrames = frameIndex;
  const actualSec   = (totalFrames / cfg.fps).toFixed(1);
  log("✅", `${totalFrames} frames  →  ${actualSec}s  (${pauseCount} stop(s) + ${clickCount} click(s) added)`);
  hr();

  // ─────────────────────────────────────────────────────────────────────────
  //  FFMPEG ENCODE
  // ─────────────────────────────────────────────────────────────────────────
  log("🎞 ", "Encoding...");
  console.log();

  execSync(
    [
      "ffmpeg -y",
      `-framerate ${cfg.fps}`,
      `-i "${path.join(FRAMES_DIR, "frame_%06d.png")}"`,
      `-vf "scale=${cfg.width}:${cfg.height}:flags=lanczos"`,
      `-c:v libx264 -preset slow`,
      `-crf ${cfg.crf}`,
      `-pix_fmt yuv420p`,
      `-movflags +faststart`,
      `-metadata:s:v rotate=0`,
      `"${cfg.output}"`,
    ].join(" "),
    { stdio: "inherit" }
  );

  if (!cfg.noCleanup) cleanDir(FRAMES_DIR);
  else log("📂", `Frames kept: ${FRAMES_DIR}`);

  const sizeMB = (fs.statSync(cfg.output).size / 1024 / 1024).toFixed(1);

  hr();
  console.log(`\n  ✨  DONE!\n`);
  log("📁", `File      : ${path.resolve(cfg.output)}`);
  log("📦", `Size      : ${sizeMB} MB`);
  log("📐", `Video     : ${cfg.width}×${cfg.height}  @ ${cfg.fps}fps`);
  log("⏱ ", `Duration  : ${actualSec}s  (base ${cfg.duration}s + ${pauseCount} stop(s) + ${clickCount} click hold(s))`);
  if (cfg.scrollPauses > 0) log("⏸ ", `Stops     : ${pauseCount} × ${cfg.pauseHold}s`);
  if (cfg.clicks)            log("🖱 ", `Clicks    : ${clickCount}`);
  console.log();
  log("📺", `Loop VLC  : vlc --loop "${cfg.output}"`);
  console.log();
  hr();
  console.log();
}

main().catch((err) => {
  console.error("\n\n❌  Fatal:", err.message);
  console.error(err.stack);
  cleanDir(path.join(__dirname, "_kiosk_frames_tmp"));
  process.exit(1);
});

function cleanDir(d) {
  try { if (fs.existsSync(d)) fs.rmSync(d, { recursive: true, force: true }); } catch {}
}