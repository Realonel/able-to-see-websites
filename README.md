# ReelForge

A local MCP server that edits video inside Claude (or any MCP client): silence cutting, burned-in captions and word plates, motion labels, synthesized sound effects, ducked music and camera moves, driven by plain English or one JSON call. Everything runs on your machine with a bundled ffmpeg; there is no API key, account or upload.

This repository also contains the landing page that introduces it.

## Install in Claude Desktop

Requirements: Claude Desktop and Node.js 18+.

1. Clone or download this repository and open its folder.
2. Install the server and register it in Claude Desktop:

   ```bash
   cd mcp-server
   npm install
   npm run setup:claude-desktop
   ```

   The setup command adds ReelForge to `claude_desktop_config.json` and uses the absolute path of your Node binary, so it works even when Claude Desktop does not inherit your shell `PATH`. It preserves your other MCP servers and settings. If the config already exists, the original is backed up once as `claude_desktop_config.json.bak`. Rerun the command if you move the repository or upgrade Node.

3. Quit Claude Desktop completely and reopen it.
4. Ask Claude: `List my ReelForge skills.` Once it sees the tools, give it a clip and an instruction, for example:

   > Make `./clip.mp4` into an aurora reel: cut the pauses, add captions and labels, mix my track `./intro.mp3`, and save it as `reel-01.mp4`.

Claude Desktop starts ReelForge locally over stdio when it needs a tool. There is no localhost URL or network port to open. Footage stays in the folders you name.

Config locations used by the setup command:

- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
- Windows: `%APPDATA%\Claude\claude_desktop_config.json`
- Linux: `~/.config/Claude/claude_desktop_config.json`

The command stops without changing the file if the existing config is not valid JSON or does not contain a JSON object.

### Optional: local transcription

Captions and word timing from speech need a local Whisper environment (macOS and Linux, Python 3):

```bash
cd mcp-server
python3 -m venv .venv
.venv/bin/pip install faster-whisper
```

Without it, you can still pass `words` or an SRT file to `add_captions`. The first transcription downloads a Whisper model once, so it needs an internet connection on that first run.

## Manual connection

Use these if you prefer to edit the client config yourself or use a different MCP client. Replace `/absolute/path/to/reelforge` with the folder where you put this repository.

Claude Desktop (`Settings > Developer > Edit Config`):

```json
{
  "mcpServers": {
    "reelforge": {
      "command": "node",
      "args": ["/absolute/path/to/reelforge/mcp-server/src/index.js"]
    }
  }
}
```

Claude Code:

```bash
claude mcp add reelforge -- node /absolute/path/to/reelforge/mcp-server/src/index.js
```

Codex (`~/.codex/config.toml`):

```toml
[mcp_servers.reelforge]
command = "node"
args = ["/absolute/path/to/reelforge/mcp-server/src/index.js"]
```

Node 18+ is the only requirement: `ffmpeg-static` and `ffprobe-static` ship the binaries, so no system ffmpeg is needed. If npm skips install scripts on your machine, run `node node_modules/ffmpeg-static/install.js` from `mcp-server/`.

## Run the website

It is a plain static site. Open `index.html`, or serve the folder:

```bash
python3 -m http.server 3000
```

## Layout

- `index.html`, `styles.css`, `app.js`, `assets/fonts/` — the landing website (static site, no build step)
- `mcp-server/` — the MCP server (Node ESM)
  - `src/index.js` — tool registration over stdio
  - `src/skills.js` — the 9 built-in style presets (palettes, caption mode, font, look, camera, sfx, cut)
  - `src/guides.js` — loads the bundled editing guides under `guides/`
  - `src/pipeline.js` — the `run_skill` pipeline wiring the other tools together
  - `src/probe.js`, `cut.js`, `transcribe.js`, `camera.js`, `grade.js`, `ass.js`, `audio.js` — one module per edit layer
  - `scripts/setup-claude-desktop.mjs` — registers the server in Claude Desktop
  - `scripts/transcribe.py` — optional local Whisper transcription (faster-whisper)
  - `test/e2e.mjs` — end-to-end check that spawns the server over stdio, verifies every tool is registered and runs the editing flow on a generated clip
  - `skills/` — where custom style profiles are saved as small JSON files
  - `guides/` — bundled editing guides read through `list_guides` and `get_guide`

## Tools

- `list_skills` — list the built-in presets and any saved custom ones
- `list_guides` — list the bundled editing and motion-design guides
- `get_guide` — read one guide by id while choosing cuts, captions, pacing and styles
- `analyze_video` — probe a clip and report silences, removable seconds and kept segments
- `cut_silences` — remove pauses (and optionally tighten the result)
- `transcribe_video` — local Whisper transcript with word timings, or accept provided words/SRT
- `add_captions` — burn captions in word, karaoke or phrase mode with a chosen font and plate
- `add_graphics` — animated big words, labels and sticker titles
- `camera_and_look` — punch-ins, slow zoom, shake, reframe and colour looks
- `add_sound` — synthesized whooshes, pops, impacts, risers and ducked music beds
- `run_skill` — one call that applies a preset end to end and reports what it did
- `save_style_profile` — save a custom style as JSON under `mcp-server/skills/`

## Built-in skills

`billboard`, `layercut`, `spiral`, `vox-collage`, `eclipse`, `explainer`, `wine`, `aurora`, `retro`.

## Test

```bash
cd mcp-server && npm test
```

The unit tests cover bundled guides and skills, the landing-page tabs, and the Claude Desktop setup merge. The end-to-end check generates a synthetic sample clip with ffmpeg, starts the server over stdio, checks that all 12 tools are registered, exercises the editing pipeline, guide lookups and the custom-profile flow, and removes its temporary files.

## Limitations

- Text and graphics are layered on top of the frame; there is no subject matting, so text cannot sit *behind* a person.
- It does not source b-roll, generate music or generate footage; you provide the clip and any music.
- Camera moves transform the whole frame; there is no per-object tracking.
- Optional Whisper transcription uses the macOS/Linux `.venv/bin/python` layout; Windows can still edit with a supplied transcript or SRT.
- `node_modules/` and `mcp-server/.venv/` are local installs and are ignored by git.

## License

ReelForge's own code and website are MIT — see [LICENSE](LICENSE). Bundled editing guides and fonts come from third-party open-source projects and keep their own licenses; see the guide front matter and embedded font metadata.
