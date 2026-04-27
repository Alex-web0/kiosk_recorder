#!/usr/bin/env node
/**
 * ╔══════════════════════════════════════════════════════════════╗
 * ║                  KIOSK WEBSITE RECORDER                     ║
 * ║   Portrait video · smooth scroll · random grid clicks       ║
 * ╚══════════════════════════════════════════════════════════════╝
 *
 * REQUIREMENTS:
 *   node >= 18   →  https://nodejs.org
 *   ffmpeg       →  brew install ffmpeg  /  apt install ffmpeg
 *
 * FIRST RUN — puppeteer installs itself automatically (~150 MB, one-time)
 *
 * USAGE:
 *   node record-kiosk.js --url https://your-site.com [options]
 *
 * EXAMPLES:
 *   node record-kiosk.js --url https://example.com
 *   node record-kiosk.js --url https://shop.com --clicks --duration 30
 *   node record-kiosk.js --url https://site.com --width 1080 --height 1920 --crf 16
 *   node record-kiosk.js --url https://site.com --output kiosk.mp4 --pause 2 --fps 60
 *
 * KIOSK LOOP (VLC):
 *   vlc --loop kiosk_output.mp4
 */

"use strict";

const { execSync } = require("child_process");
const fs           = require("fs");
const path         = require("path");

// ─────────────────────────────────────────────────────────────────────────────
//  CLI ARGUMENT PARSER
// ─────────────────────────────────────────────────────────────────────────────
function parseArgs(argv) {
  const args  = argv.slice(2);
  const flags = {};

  for (let i = 0; i < args.length; i++) {
    const key  = args[i];
    const next = args[i + 1];
    const val  = next && !next.startsWith("--") ? next : null;

    switch (key) {
      case "--help":
      case "-h":             flags.help          = true;              break;
      case "--clicks":       flags.clicks        = true;              break;
      case "--no-cleanup":   flags.noCleanup     = true;              break;
      case "--url":          flags.url           = val; if (val) i++; break;
      case "--output":       flags.output        = val; if (val) i++; break;
      case "--width":        flags.width         = val ? parseInt(val, 10) : null; if (val) i++; break;
      case "--height":       flags.height        = val ? parseInt(val, 10) : null; if (val) i++; break;
      case "--fps":          flags.fps           = val ? parseInt(val, 10) : null; if (val) i++; break;
      case "--duration":     flags.duration      = val ? parseInt(val, 10) : null; if (val) i++; break;
      case "--pause":        flags.pause         = val ? parseInt(val, 10) : null; if (val) i++; break;
      case "--crf":          flags.crf           = val ? parseInt(val, 10) : null; if (val) i++; break;
      case "--click-interval": flags.clickInterval = val ? parseInt(val, 10) : null; if (val) i++; break;
      case "--click-hold":     flags.clickHold     = val ? parseInt(val, 10) : null; if (val) i++; break;
    }
  }
  return flags;
}

// ─────────────────────────────────────────────────────────────────────────────
//  HELP TEXT
// ─────────────────────────────────────────────────────────────────────────────
function showHelp() {
  console.log(`
  ╔══════════════════════════════════════════════════════════════╗
  ║              KIOSK WEBSITE RECORDER — HELP                  ║
  ╚══════════════════════════════════════════════════════════════╝

  USAGE
    node record-kiosk.js --url <url> [options]

  REQUIRED
    --url <url>                Website URL to record

  VIDEO SETTINGS
    --output <file>            Output filename           [kiosk_output.mp4]
    --width  <px>              Viewport width            [1080]
    --height <px>              Viewport height           [1920]
    --fps    <n>               Frames per second         [30]
    --crf    <0-51>            Quality: lower = better   [18]
                                 16 = excellent · 23 = good · 28 = smaller file

  TIMING
    --duration <sec>           Total recording seconds   [24]
    --pause    <sec>           Static hold before scroll [4]
                               Scroll fills the remaining duration

  RANDOM GRID CLICKS
    --clicks                   Enable random grid click mode
    --click-interval <sec>     Seconds between clicks    [6]
    --click-hold     <sec>     Seconds to record after   [3]
                               each click (captures modal/effect)

  OTHER
    --no-cleanup               Keep raw PNG frames after encoding
    --help  / -h               Show this help

  EXAMPLES
    # Basic 24-second portrait kiosk recording
    node record-kiosk.js --url https://example.com

    # 30 seconds, excellent quality, custom filename
    node record-kiosk.js --url https://shop.com --duration 30 --crf 16 --output store.mp4

    # Click random grid items every 8 seconds, hold 3s after each click
    node record-kiosk.js --url https://portfolio.com --clicks --click-interval 8

    # Landscape kiosk (e.g. 16:9 4K)
    node record-kiosk.js --url https://site.com --width 3840 --height 2160

    # Short pause, 60fps, keep frames for inspection
    node record-kiosk.js --url https://site.com --pause 1 --fps 60 --no-cleanup

    # Loop output in VLC
    vlc --loop kiosk_output.mp4
  `);
}

// ─────────────────────────────────────────────────────────────────────────────
//  EASING — cubic ease-in-out
//  t: 0 → 1 in,  returns: 0 → 1 out  (slow start, fast middle, slow stop)
// ─────────────────────────────────────────────────────────────────────────────
function easeInOutCubic(t) {
  return t < 0.5
    ? 4 * t * t * t
    : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

// ─────────────────────────────────────────────────────────────────────────────
//  JS INJECTED INTO PAGE — finds visible "grid item" candidates
// ─────────────────────────────────────────────────────────────────────────────
const JS_FIND_GRID_ITEMS = `
  (() => {
    // ordered from most-specific to most-general
    const selectors = [
      '[class*="card"]',
      '[class*="tile"]',
      '[class*="item"]',
      '[class*="product"]',
      '[class*="post"]',
      '[class*="grid"] > *',
      '[class*="list"] > li',
      'article',
      '.masonry > *',
      'ul > li',
      'a[href]',
    ];

    const seen  = new Set();
    const found = [];

    for (const sel of selectors) {
      let els;
      try { els = document.querySelectorAll(sel); }
      catch { continue; }

      for (const el of els) {
        if (seen.has(el)) continue;
        seen.add(el);

        const r = el.getBoundingClientRect();
        const visible =
          r.top    >= 0 && r.bottom <= window.innerHeight &&
          r.left   >= 0 && r.right  <= window.innerWidth  &&
          r.width  > 40 && r.height > 40;

        if (!visible) continue;

        found.push({
          x:   Math.round(r.left + r.width  / 2),
          y:   Math.round(r.top  + r.height / 2),
          w:   Math.round(r.width),
          h:   Math.round(r.height),
          tag: el.tagName,
          cls: el.className.toString().slice(0, 60),
        });
      }

      if (found.length >= 20) break;
    }

    return found;
  })()
`;

// ─────────────────────────────────────────────────────────────────────────────
//  CLOSE / DISMISS BUTTON SELECTORS
//  Tried in order when dismissing a modal after a click
// ─────────────────────────────────────────────────────────────────────────────
const CLOSE_SELECTORS = [
  '[aria-label="close"]',
  '[aria-label="Close"]',
  '[aria-label="Dismiss"]',
  '[class*="close"]',
  '[class*="dismiss"]',
  '[class*="modal"] button',
  '[class*="dialog"] button',
  '[class*="lightbox"] button',
  '[class*="overlay"] button',
  '.fancybox-close',
  '.mfp-close',
  'button[data-dismiss]',
  '[data-testid="modal-close"]',
];

// ─────────────────────────────────────────────────────────────────────────────
//  UTILITIES
// ─────────────────────────────────────────────────────────────────────────────
const pad  = (n, d = 6) => String(n).padStart(d, "0");
const hr   = ()          => console.log("─".repeat(64));
const log  = (e, m)      => console.log(`${e}  ${m}`);
const wait = (ms)        => new Promise((r) => setTimeout(r, ms));
const rnd  = (a, b)      => Math.floor(Math.random() * (b - a + 1)) + a;

function progressBar(label, cur, total) {
  const pct  = Math.min(100, Math.round((cur / total) * 100));
  const fill = Math.floor(pct / 4);
  const bar  = "█".repeat(fill) + "░".repeat(25 - fill);
  process.stdout.write(`\r  ${label}  [${bar}] ${String(pct).padStart(3)}%  ${cur}/${total}  `);
}

function checkFfmpeg() {
  try { execSync("ffmpeg -version", { stdio: "ignore" }); }
  catch {
    console.error("\n❌  FFmpeg not found.\n    macOS: brew install ffmpeg\n    Ubuntu: sudo apt install ffmpeg\n");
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

function initDir(dir) {
  if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
}

function cleanDir(dir) {
  if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
}

// ─────────────────────────────────────────────────────────────────────────────
//  MAIN
// ─────────────────────────────────────────────────────────────────────────────
async function main() {
  const flags = parseArgs(process.argv);

  if (flags.help || !flags.url) {
    showHelp();
    process.exit(flags.help ? 0 : 1);
  }

  // ── Resolve config (flags override defaults) ───────────────────────────────
  const cfg = {
    url:           flags.url,
    output:        flags.output        || "kiosk_output.mp4",
    width:         flags.width         || 1080,
    height:        flags.height        || 1920,
    fps:           flags.fps           || 30,
    duration:      flags.duration      || 24,     // ← 24s default total
    pause:         flags.pause         ?? 4,      // ← 4s static before scroll
    crf:           flags.crf           || 18,
    clicks:        flags.clicks        || false,
    clickInterval: flags.clickInterval || 6,      // sec between grid clicks
    clickHold:     flags.clickHold     || 3,      // sec to hold after click
    noCleanup:     flags.noCleanup     || false,
  };

  const FRAMES_DIR    = path.join(__dirname, "_kiosk_frames_tmp");
  const TOTAL_FRAMES  = cfg.fps * cfg.duration;               // e.g. 30×24=720
  const PAUSE_FRAMES  = cfg.fps * cfg.pause;                   // e.g. 30×4=120
  const SCROLL_FRAMES = TOTAL_FRAMES - PAUSE_FRAMES;           // e.g. 600
  const CLICK_EVERY_F = cfg.fps * cfg.clickInterval;           // frames between clicks
  const CLICK_HOLD_F  = cfg.fps * cfg.clickHold;               // frames held after click

  // ── Banner ────────────────────────────────────────────────────────────────
  hr();
  console.log("  🎬  KIOSK WEBSITE RECORDER");
  hr();
  log("🌐", `URL            : ${cfg.url}`);
  log("📐", `Viewport       : ${cfg.width} × ${cfg.height}  (${cfg.width < cfg.height ? "portrait" : "landscape"})`);
  log("⏱ ", `Duration       : ${cfg.duration}s total  (${cfg.pause}s static  +  ${cfg.duration - cfg.pause}s scroll)`);
  log("🎞 ", `Frames         : ${TOTAL_FRAMES} @ ${cfg.fps}fps`);
  log("🏆", `Quality (CRF)  : ${cfg.crf}  (16=excellent · 23=good · 28=smaller)`);
  log("💾", `Output         : ${cfg.output}`);
  if (cfg.clicks) {
    log("🖱 ", `Grid clicks    : enabled  (every ~${cfg.clickInterval}s · hold ${cfg.clickHold}s each)`);
  }
  hr();

  // ── Pre-flight ────────────────────────────────────────────────────────────
  checkFfmpeg();
  ensurePuppeteer();
  const puppeteer = require("puppeteer");

  // ── Launch browser ────────────────────────────────────────────────────────
  log("🚀", "Launching headless Chromium...");
  const browser = await puppeteer.launch({
    headless: "new",
    args: [
      `--window-size=${cfg.width},${cfg.height}`,
      "--no-sandbox",
      "--disable-setuid-sandbox",
      "--disable-dev-shm-usage",
      "--disable-gpu",
      "--hide-scrollbars",
      "--disable-notifications",
      "--disable-popup-blocking",
      "--autoplay-policy=no-user-gesture-required",
    ],
  });

  const page = await browser.newPage();
  await page.setViewport({ width: cfg.width, height: cfg.height, deviceScaleFactor: 1 });

  // Inject: hide scrollbar, instant scroll behaviour
  await page.evaluateOnNewDocument(() => {
    const s = document.createElement("style");
    s.textContent = `
      ::-webkit-scrollbar { display: none !important; }
      *                    { scrollbar-width: none !important; }
      html                 { scroll-behavior: auto !important; }
    `;
    document.addEventListener("DOMContentLoaded", () => document.head.appendChild(s));
  });

  // ── Navigate ──────────────────────────────────────────────────────────────
  log("🌐", "Loading page (waiting for network idle)...");
  try {
    await page.goto(cfg.url, { waitUntil: "networkidle2", timeout: 60_000 });
  } catch {
    log("⚠ ", "networkidle2 timed out — continuing (page may still be loading)");
  }

  log("⏳", "Settling (1.5s) for animations, fonts, lazy images...");
  await wait(1500);

  const pageH    = await page.evaluate(() => document.body.scrollHeight);
  const maxScroll = Math.max(0, pageH - cfg.height);
  log("📏", `Page: ${pageH}px tall  |  Scrollable: ${maxScroll}px`);
  hr();

  // ── Frame capture ─────────────────────────────────────────────────────────
  initDir(FRAMES_DIR);
  let frameIndex      = 0;
  let clickCount      = 0;

  const capture = async () => {
    const fp = path.join(FRAMES_DIR, `frame_${pad(frameIndex++)}.png`);
    await page.screenshot({ path: fp, type: "png" });
  };

  // ── Dismiss helper: close button → Escape fallback ────────────────────────
  const tryDismiss = async () => {
    for (const sel of CLOSE_SELECTORS) {
      try {
        const el = await page.$(sel);
        if (el) {
          await el.click();
          await wait(400);
          log("🚪", `Dismissed via: ${sel}`);
          return;
        }
      } catch { /* selector absent */ }
    }
    await page.keyboard.press("Escape");
    await wait(300);
    log("🚪", "Dismissed via Escape");
  };

  // ── Grid click helper ─────────────────────────────────────────────────────
  const doGridClick = async () => {
    let items;
    try { items = await page.evaluate(JS_FIND_GRID_ITEMS); }
    catch { return false; }

    if (!items || items.length === 0) {
      log("🖱 ", "No clickable grid items found in viewport — skipping");
      return false;
    }

    const t = items[rnd(0, items.length - 1)];
    log("🖱 ", `Click #${++clickCount} → <${t.tag}> (${t.x},${t.y}) ${t.w}×${t.h}px  [${t.cls || "no class"}]`);

    try {
      await page.mouse.click(t.x, t.y);
      await wait(500);   // settle before recording click result
    } catch {
      log("⚠ ", "Click failed — element may have moved");
      return false;
    }
    return true;
  };

  // ─────────────────────────────────────────────────────────────────────────
  //  PHASE 1 — Static hold (default 4 seconds)
  // ─────────────────────────────────────────────────────────────────────────
  console.log(`\n  ▶  Phase 1 — Static intro  (${cfg.pause}s = ${PAUSE_FRAMES} frames)`);
  for (let i = 0; i < PAUSE_FRAMES; i++) {
    await capture();
    progressBar("Holding  ", i + 1, PAUSE_FRAMES);
  }
  console.log();

  // ─────────────────────────────────────────────────────────────────────────
  //  PHASE 2 — Smooth scroll  (+optional random grid clicks)
  //
  //  Scroll uses cubic ease-in-out so motion feels organic.
  //  When --clicks is active: every CLICK_EVERY_F frames, pause scroll,
  //  click a random visible grid element, hold CLICK_HOLD_F frames
  //  (so the modal/effect is recorded), then dismiss and resume.
  // ─────────────────────────────────────────────────────────────────────────
  const scrollLabel = cfg.clicks
    ? `  ▶  Phase 2 — Scroll + random clicks  (${cfg.duration - cfg.pause}s = ${SCROLL_FRAMES} frames)`
    : `  ▶  Phase 2 — Smooth scroll  (${cfg.duration - cfg.pause}s = ${SCROLL_FRAMES} frames)`;
  console.log(`\n${scrollLabel}`);

  let framesSinceClick = rnd(
    Math.floor(CLICK_EVERY_F * 0.5),   // don't click immediately — wait a bit first
    CLICK_EVERY_F
  );

  for (let i = 0; i < SCROLL_FRAMES; i++) {
    // ── Click trigger ──────────────────────────────────────────────────────
    if (cfg.clicks && framesSinceClick >= CLICK_EVERY_F) {
      console.log();  // newline after progress bar

      const clicked = await doGridClick();

      if (clicked) {
        // Record hold frames while modal / effect is visible
        console.log(`       ↳ Recording ${cfg.clickHold}s hold...`);
        for (let h = 0; h < CLICK_HOLD_F; h++) {
          await capture();
          progressBar("  Hold   ", h + 1, CLICK_HOLD_F);
        }
        console.log();

        // Dismiss and let page settle before resuming scroll
        await tryDismiss();
        await wait(600);
      }

      // Reset with slight jitter so clicks don't feel robotic
      framesSinceClick = rnd(
        Math.floor(CLICK_EVERY_F * 0.7),
        Math.floor(CLICK_EVERY_F * 1.3)
      );
      console.log();  // spacing before scroll bar resumes
    }

    // ── Eased scroll position ──────────────────────────────────────────────
    const t       = i / Math.max(SCROLL_FRAMES - 1, 1);   // 0 → 1
    const eased   = easeInOutCubic(t);
    const scrollY = Math.round(eased * maxScroll);

    await page.evaluate(
      (y) => window.scrollTo({ top: y, behavior: "instant" }),
      scrollY
    );

    await capture();
    progressBar("Scrolling", i + 1, SCROLL_FRAMES);
    framesSinceClick++;
  }

  console.log("\n");
  await browser.close();

  const totalFrames   = frameIndex;
  const actualDurSec  = (totalFrames / cfg.fps).toFixed(1);
  log("✅", `${totalFrames} frames captured  →  ${actualDurSec}s  (${clickCount} click hold(s) added)`);
  hr();

  // ─────────────────────────────────────────────────────────────────────────
  //  FFMPEG ENCODE
  // ─────────────────────────────────────────────────────────────────────────
  log("🎞 ", "Encoding with FFmpeg...");
  console.log();

  const ffmpegCmd = [
    "ffmpeg -y",
    `-framerate ${cfg.fps}`,
    `-i "${path.join(FRAMES_DIR, "frame_%06d.png")}"`,
    `-vf "scale=${cfg.width}:${cfg.height}:flags=lanczos"`,
    `-c:v libx264`,
    `-preset slow`,
    `-crf ${cfg.crf}`,
    `-pix_fmt yuv420p`,
    `-movflags +faststart`,
    `-metadata:s:v rotate=0`,
    `"${cfg.output}"`,
  ].join(" ");

  execSync(ffmpegCmd, { stdio: "inherit" });

  // ── Cleanup frames ────────────────────────────────────────────────────────
  if (!cfg.noCleanup) {
    cleanDir(FRAMES_DIR);
  } else {
    log("📂", `Raw frames kept: ${FRAMES_DIR}`);
  }

  const sizeMB = (fs.statSync(cfg.output).size / 1024 / 1024).toFixed(1);

  // ── Final summary ─────────────────────────────────────────────────────────
  hr();
  console.log(`\n  ✨  DONE!\n`);
  log("📁", `File      : ${path.resolve(cfg.output)}`);
  log("📦", `Size      : ${sizeMB} MB`);
  log("📐", `Video     : ${cfg.width}×${cfg.height}  ${cfg.width < cfg.height ? "portrait" : "landscape"}  @ ${cfg.fps}fps`);
  log("⏱ ", `Duration  : ${actualDurSec}s  (${cfg.duration}s base + ${clickCount} × ${cfg.clickHold}s click holds)`);
  if (cfg.clicks) log("🖱 ", `Clicks    : ${clickCount} random grid element(s)`);
  console.log();
  log("📺", `Loop VLC  : vlc --loop "${cfg.output}"`);
  console.log();
  hr();
  console.log();
}

// ─────────────────────────────────────────────────────────────────────────────
main().catch((err) => {
  console.error("\n\n❌  Fatal error:", err.message);
  console.error(err.stack);
  cleanDir(path.join(__dirname, "_kiosk_frames_tmp"));
  process.exit(1);
});

// ─────────────────────────────────────────────────────────────────────────────
//  cleanDir is used in the catch block above so needs to be hoisted or defined
//  before main() — redeclare it here as a plain function for the error handler
// ─────────────────────────────────────────────────────────────────────────────
function cleanDir(dir) {
  try {
    if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
  } catch { /* ignore cleanup errors */ }
}
