# 🎬 Kiosk Website Recorder

**Convert any website into a smooth video for kiosk displays**

Tired of dealing with poorly-equipped kiosk screens? Those vertical displays with outdated Android versions, terrible software, and barely functional file browsers? This tool solves that problem.

Simply provide a URL and get a high-quality portrait video (1080x1920) ready to loop on any kiosk screen. No more wrestling with incompatible software or limited browsers—just export your website as MP4 and play it.

## ✨ Features

- 📱 **Portrait-first**: Default 1080×1920 for vertical kiosk displays (customizable to any resolution)
- 🎨 **Smooth scrolling**: Cubic easing for natural, organic movement
- 🖱️ **Interactive mode**: Optional random grid clicks to showcase dynamic content
- 🎞️ **High quality**: Configurable CRF encoding (excellent to compact)
- ⚡ **Simple CLI**: One command, no config files needed
- 🔁 **Loop-ready**: Perfect for continuous playback on display screens

## 📋 Requirements

- **Node.js** 18+ → [nodejs.org](https://nodejs.org)
- **FFmpeg** → `brew install ffmpeg` (macOS) or `sudo apt install ffmpeg` (Ubuntu)

> 📦 Puppeteer (~150 MB) auto-installs on first run

## 🚀 Quick Start

### Try It Now (6-second demo)

```bash
node record-kiosk.js --url https://sh.salehwaleed.com --duration 6 --pause 1
```

This quick test creates a 6-second video so you can see the tool in action immediately.

### More Examples

```bash
# Basic recording (24 seconds, portrait 1080x1920)
node record-kiosk.js --url https://example.com

# Custom duration and quality
node record-kiosk.js --url https://shop.com --duration 30 --crf 16

# With random clicks every 6 seconds
node record-kiosk.js --url https://portfolio.com --clicks --click-interval 6

# Landscape 4K kiosk
node record-kiosk.js --url https://site.com --width 3840 --height 2160
```

## 📖 Usage

```bash
node record-kiosk.js --url <url> [options]
```

### Required

| Option        | Description           |
| ------------- | --------------------- |
| `--url <url>` | Website URL to record |

### Video Settings

| Option            | Description                                                           | Default            |
| ----------------- | --------------------------------------------------------------------- | ------------------ |
| `--output <file>` | Output filename                                                       | `kiosk_output.mp4` |
| `--width <px>`    | Viewport width                                                        | `1080`             |
| `--height <px>`   | Viewport height                                                       | `1920`             |
| `--fps <n>`       | Frames per second                                                     | `30`               |
| `--crf <0-51>`    | Quality (lower = better)<br>16 = excellent · 23 = good · 28 = smaller | `18`               |

### Timing

| Option             | Description                         | Default |
| ------------------ | ----------------------------------- | ------- |
| `--duration <sec>` | Total recording duration            | `24`    |
| `--pause <sec>`    | Static hold before scrolling starts | `4`     |

### Interactive Mode

| Option                   | Description                                          | Default |
| ------------------------ | ---------------------------------------------------- | ------- |
| `--clicks`               | Enable random grid click mode                        | `false` |
| `--click-interval <sec>` | Seconds between clicks                               | `6`     |
| `--click-hold <sec>`     | Hold time after each click (captures modals/effects) | `3`     |

### Other Options

| Option          | Description                        |
| --------------- | ---------------------------------- |
| `--no-cleanup`  | Keep raw PNG frames after encoding |
| `--help` / `-h` | Show help message                  |

## 💡 Examples

**Standard kiosk recording:**

```bash
node record-kiosk.js --url https://example.com
```

**Excellent quality with custom filename:**

```bash
node record-kiosk.js --url https://shop.com --duration 30 --crf 16 --output store.mp4
```

**Interactive showcase with clicks:**

```bash
node record-kiosk.js --url https://portfolio.com --clicks --click-interval 8 --click-hold 3
```

**60fps high-quality recording:**

```bash
node record-kiosk.js --url https://site.com --fps 60 --crf 16 --pause 2
```

**Keep frames for inspection:**

```bash
node record-kiosk.js --url https://site.com --no-cleanup
```

## 🔁 Looping Your Video

### VLC Player

```bash
vlc --loop kiosk_output.mp4
```

### Android Kiosk Apps

Simply transfer the MP4 file and set it to loop in any basic video player or kiosk app.

## 📝 How It Works

1. **Launch**: Starts headless Chromium with your specified dimensions
2. **Load**: Navigates to your URL and waits for content to settle
3. **Capture**: Takes PNG screenshots for each frame
   - Static intro (configurable pause duration)
   - Smooth scroll with cubic easing
   - Optional random clicks on grid items
4. **Encode**: FFmpeg stitches frames into optimized MP4
5. **Done**: Clean, loop-ready video for your kiosk display

## 🎯 Use Cases

- Trade show displays and exhibitions
- Retail store screens
- Restaurant menu boards
- Portfolio/gallery displays
- Information kiosks
- Event signage
- Museum exhibits

## ⚙️ Quality Guide

| CRF Value | Quality    | File Size  | Use Case                         |
| --------- | ---------- | ---------- | -------------------------------- |
| 16        | Excellent  | Large      | Premium displays, short videos   |
| 18        | Very Good  | Medium     | **Default** - Best balance       |
| 23        | Good       | Small      | Long loops, bandwidth concerns   |
| 28        | Acceptable | Very Small | Low-res displays, storage limits |

## 🛠️ Troubleshooting

**FFmpeg not found?**

- macOS: `brew install ffmpeg`
- Ubuntu/Debian: `sudo apt install ffmpeg`
- Windows: Download from [ffmpeg.org](https://ffmpeg.org/download.html)

**Page not loading completely?**

- Increase settle time by editing the script (line ~340: `await wait(1500)`)
- Try running with `--no-cleanup` to inspect frames

**Video too large?**

- Increase CRF value: `--crf 23` or `--crf 28`
- Reduce FPS: `--fps 24`
- Reduce duration: `--duration 20`

## 📄 License

Free to use for any purpose. No attribution required.

---

**Made for anyone tired of fighting with kiosk screen software. Just export and play. 🎬**
