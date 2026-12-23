#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { listSkills } from './skills.js';
import { analyzeVideo, cutSilences, runSkill, cameraAndLook, addSound, saveStyleProfile, defaultOutputPath } from './pipeline.js';
import { transcribeVideo, transcriptionAvailable, transcriptionHint } from './transcribe.js';
import { SFX_KINDS } from './audio.js';
import { LOOKS } from './grade.js';
import { CAMERA_TYPES } from './camera.js';
import { listGuides, getGuide } from './guides.js';
import path from 'node:path';

const transcriptSchema = z.union([
  z.string().describe('Plain transcript text (timings are distributed evenly across speech).'),
  z.array(z.any()).describe('Word list: [{ text, start, end }] in seconds, or phrase/segment list with start/end.'),
  z.record(z.any()).describe('{ words: [{ text, start, end }] } or { segments: [{ text, start, end }] }.'),
]);

function ok(data) {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
}

function fail(err) {
  return { isError: true, content: [{ type: 'text', text: `Error: ${err instanceof Error ? err.message : String(err)}` }] };
}

async function wrap(fn) {
  try {
    return ok(await fn());
  } catch (err) {
    return fail(err);
  }
}

const server = new McpServer({ name: 'reelforge', version: '0.1.0' });

server.registerTool(
  'list_skills',
  {
    title: 'List reel skills',
    description:
      'List the built-in reel editing styles ("skills") plus any saved custom style profiles, with their caption mode, fonts, camera move, color look, palette, sound settings and whether pause-cutting is on. Call this first to choose a skill for run_skill.',
    inputSchema: {},
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async () =>
    wrap(async () => ({
      skills: listSkills().map((s) => ({
        id: s.id,
        name: s.name,
        custom: Boolean(s.custom),
        tagline: s.tagline,
        description: s.description,
        aspect: s.aspect,
        caption_mode: s.captions?.mode,
        caption_font: s.captions?.font,
        caption_position: s.captions?.position,
        big_word: s.graphics?.bigWord?.enabled !== false ? { font: s.graphics?.bigWord?.font, position: s.graphics?.bigWord?.position } : null,
        camera: typeof s.camera === 'string' ? s.camera : s.camera?.type,
        look: s.look,
        palette: s.palette,
        cut_silences: s.cut?.enabled !== false,
        sfx: s.sfx,
        music: s.music,
      })),
      looks: Object.keys(LOOKS),
      camera_moves: CAMERA_TYPES,
      sound_effects: Object.keys(SFX_KINDS),
    })),
);

server.registerTool(
  'analyze_video',
  {
    title: 'Analyze a video',
    description:
      'Inspect a video file: duration, resolution, frame rate, audio track, detected silent gaps and a pause-cut plan (how many segments, how many seconds are removable). Read-only: writes nothing.',
    inputSchema: {
      input_path: z.string().describe('Path to the source video file.'),
      silence_db: z.number().optional().describe('Silence threshold in dB (default -35; higher = stricter).'),
      min_silence: z.number().optional().describe('Minimum pause length in seconds to count as silence (default 0.35).'),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async (args) => wrap(() => analyzeVideo(args.input_path, args)),
);

server.registerTool(
  'cut_silences',
  {
    title: 'Cut pauses',
    description: 'Remove silent gaps from a talking video (jump cuts) while keeping audio and video in sync. Returns the cut clip path and the kept timeline segments.',
    inputSchema: {
      input_path: z.string().describe('Path to the source video file.'),
      output_path: z.string().optional().describe('Where to write the cut clip (default: <name>.cut.mp4 next to the input).'),
      silence_db: z.number().optional().describe('Silence threshold in dB (default -35).'),
      min_silence: z.number().optional().describe('Minimum pause length in seconds to cut (default 0.35).'),
      padding: z.number().optional().describe('Seconds of speech kept around each cut (default 0.08).'),
      min_segment: z.number().optional().describe('Drop kept segments shorter than this many seconds (default 0.3).'),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  async (args) => wrap(() => cutSilences(args.input_path, args)),
);

server.registerTool(
  'transcribe_video',
  {
    title: 'Transcribe a video',
    description:
      'Transcribe speech with word-level timestamps using local faster-whisper (Whisper). Returns text, segments and words [{ text, start, end }] in seconds. Use the words as the transcript input for add_captions, add_graphics or run_skill.',
    inputSchema: {
      input_path: z.string().describe('Path to the video or audio file.'),
      language: z.string().optional().describe('ISO language code such as "en" (auto-detected when omitted).'),
      model_size: z.enum(['tiny', 'base', 'small', 'medium', 'large-v3']).optional().describe('Whisper model size (default base).'),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async (args) =>
    wrap(async () => {
      if (!transcriptionAvailable()) throw new Error(transcriptionHint());
      return transcribeVideo(args.input_path, { language: args.language, modelSize: args.model_size || 'base' });
    }),
);

server.registerTool(
  'add_captions',
  {
    title: 'Add captions',
    description:
      'Burn styled, animated captions onto a video using a skill\'s caption look (word-by-word, karaoke highlight or phrase). Pass transcript words/SRT, or omit both to auto-transcribe with local Whisper. No cuts, no camera moves, no sound changes.',
    inputSchema: {
      input_path: z.string().describe('Path to the source video file.'),
      output_path: z.string().optional().describe('Output file path (default: <name>.captions.mp4 next to the input).'),
      transcript: transcriptSchema.optional().describe('Transcript with timings. Omit to auto-transcribe locally.'),
      srt_path: z.string().optional().describe('Path to an .srt subtitle file (used instead of transcript).'),
      skill: z.string().optional().describe('Skill whose caption look to use (default aurora).'),
      caption_mode: z.enum(['word', 'karaoke', 'phrase']).optional().describe('Override the caption mode.'),
      aspect: z.string().optional().describe('Output aspect: source, 9:16, 16:9, 1:1, 4:5, 4:3, 3:4 (default source).'),
      language: z.string().optional().describe('Language hint for auto-transcription.'),
      model_size: z.enum(['tiny', 'base', 'small', 'medium', 'large-v3']).optional(),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  async (args) =>
    wrap(() =>
      runSkill({
        ...args,
        aspect: args.aspect || 'source',
        output_path: args.output_path || defaultOutputPath(args.input_path, 'captions'),
        skip: { cut: true, graphics: true, camera: true, grade: true, sound: true },
      }),
    ),
);

server.registerTool(
  'add_graphics',
  {
    title: 'Add motion graphics',
    description:
      'Add animated typography graphics from the transcript: giant display word plates and animated lower-third labels, in a skill\'s palette and fonts. No cuts, no camera moves, no sound changes; captions are off unless you ask for them.',
    inputSchema: {
      input_path: z.string().describe('Path to the source video file.'),
      output_path: z.string().optional().describe('Output file path (default: <name>.graphics.mp4 next to the input).'),
      transcript: transcriptSchema.optional().describe('Transcript with timings. Omit to auto-transcribe locally.'),
      srt_path: z.string().optional().describe('Path to an .srt subtitle file.'),
      skill: z.string().optional().describe('Skill whose graphic look to use (default billboard).'),
      labels: z.boolean().optional().describe('Include animated lower-third labels (default true).'),
      big_words: z.boolean().optional().describe('Include giant word plates (default true).'),
      captions: z.boolean().optional().describe('Also burn captions (default false).'),
      caption_mode: z.enum(['word', 'karaoke', 'phrase']).optional(),
      aspect: z.string().optional().describe('Output aspect: source, 9:16, 16:9, 1:1, 4:5, 4:3, 3:4 (default source).'),
      language: z.string().optional(),
      model_size: z.enum(['tiny', 'base', 'small', 'medium', 'large-v3']).optional(),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  async (args) =>
    wrap(() =>
      runSkill({
        ...args,
        captions: args.captions === true,
        aspect: args.aspect || 'source',
        output_path: args.output_path || defaultOutputPath(args.input_path, 'graphics'),
        skip: { cut: true, camera: true, grade: true, sound: true },
      }),
    ),
);

server.registerTool(
  'camera_and_look',
  {
    title: 'Camera moves and color look',
    description:
      'Apply a camera move (slow-zoom, zoom-out, punch, shake, handheld) and a color grade (clean, high-contrast, cool, warm, violet, wine, warm-gold, retro, paper) and optionally reframe to a target aspect. Video only: no cuts, captions or sound changes.',
    inputSchema: {
      input_path: z.string().describe('Path to the source video file.'),
      output_path: z.string().optional().describe('Output file path (default: <name>.look.mp4 next to the input).'),
      camera: z.enum(CAMERA_TYPES).optional().describe('Camera move to apply (default none).'),
      look: z.enum(Object.keys(LOOKS)).optional().describe('Color look to apply (default none).'),
      aspect: z.string().optional().describe('Output aspect: source, 9:16, 16:9, 1:1, 4:5, 4:3, 3:4 (default source).'),
      reframe: z.enum(['blur', 'crop']).optional().describe('How to fill a new aspect: blurred background pad or center crop (default blur).'),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  async (args) => wrap(() => cameraAndLook(args.input_path, args)),
);

server.registerTool(
  'add_sound',
  {
    title: 'Add sound effects and music',
    description:
      'Mix sound effects and/or a music bed onto a video. Pass explicit cues [{ time, kind, volume }] (kinds: whoosh, pop, impact, riser, blip), or omit cues to auto-place a whoosh after each pause and an impact at the start using the chosen skill\'s sound settings. Music loops to length, fades in/out and ducks under speech.',
    inputSchema: {
      input_path: z.string().describe('Path to the source video file.'),
      output_path: z.string().optional().describe('Output file path (default: <name>.sound.mp4 next to the input).'),
      music_path: z.string().optional().describe('Audio file to use as a looping music bed.'),
      music_volume: z.number().optional().describe('Music bed volume 0-1 (default from skill, about 0.16).'),
      cues: z.array(z.object({ time: z.number(), kind: z.string(), volume: z.number().optional() })).optional().describe('Explicit sound-effect cues in seconds.'),
      skill: z.string().optional().describe('Skill whose sound settings to use when cues are omitted (default billboard).'),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  async (args) => wrap(() => addSound(args.input_path, args)),
);

server.registerTool(
  'run_skill',
  {
    title: 'Make a reel (full edit)',
    description:
      'One-call editing pipeline: cuts silent pauses, reframes to the target aspect (default 9:16 with blurred background), applies the skill\'s camera move and color look, adds giant word plates, lower-third labels and captions from the transcript (or auto-transcribes with local Whisper when no transcript is given), and mixes sound effects plus optional music. Returns a JSON report with the output path and what was applied.',
    inputSchema: {
      input_path: z.string().describe('Path to the raw video clip.'),
      skill: z.string().optional().describe('Skill id from list_skills (default billboard).'),
      output_path: z.string().optional().describe('Output file path (default: <name>.<skill>.mp4 next to the input).'),
      transcript: transcriptSchema.optional().describe('Transcript with timings. Omit to auto-transcribe locally.'),
      srt_path: z.string().optional().describe('Path to an .srt subtitle file (used instead of transcript).'),
      music_path: z.string().optional().describe('Optional music bed file.'),
      music_volume: z.number().optional().describe('Music bed volume 0-1 (default from skill).'),
      aspect: z.string().optional().describe('Output aspect: 9:16 (default), 16:9, 1:1, 4:5, 4:3, 3:4 or source.'),
      reframe: z.enum(['blur', 'crop']).optional().describe('How to fill a new aspect: blurred pad (default) or center crop.'),
      cut_silences: z.boolean().optional().describe('Cut silent pauses (default: per skill).'),
      silence_db: z.number().optional().describe('Silence threshold in dB (default -35).'),
      min_silence: z.number().optional().describe('Minimum pause in seconds to cut (default 0.35).'),
      captions: z.boolean().optional().describe('Burn captions (default true).'),
      caption_mode: z.enum(['word', 'karaoke', 'phrase', 'none']).optional().describe('Override caption mode.'),
      big_words: z.boolean().optional().describe('Show giant word plates (default true).'),
      labels: z.boolean().optional().describe('Show lower-third labels (default true).'),
      camera: z.string().optional().describe('Override camera move (see camera_moves) or "none".'),
      look: z.string().optional().describe('Override color look (see looks) or "none".'),
      sfx: z.boolean().optional().describe('Add sound effects (default true).'),
      language: z.string().optional().describe('Language hint for auto-transcription.'),
      model_size: z.enum(['tiny', 'base', 'small', 'medium', 'large-v3']).optional(),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  async (args) => wrap(() => runSkill(args)),
);

server.registerTool(
  'list_guides',
  {
    title: 'List editing guides',
    description:
      'List the editing/motion-design guides bundled from open-source skill repos (teardown quality gates, motionmaxxing beat library, GSAP, mg-styles-15 style prompts, and more). Read one with get_guide and apply its rules when choosing cuts, captions, pacing and styles.',
    inputSchema: {},
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async () =>
    wrap(async () => ({
      guides: listGuides(),
    })),
);

server.registerTool(
  'get_guide',
  {
    title: 'Read an editing guide',
    description:
      'Read the full text of one editing guide by id (see list_guides). Use the guide to make better edit decisions: pacing, hook structure, caption wording, style rules, quality checklists.',
    inputSchema: {
      id: z.string().describe('Guide id from list_guides, e.g. "teardown" or "mg-styles/09-bauhaus".'),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async (args) => wrap(async () => ({ id: args.id, content: getGuide(args.id) })),
);

server.registerTool(
  'save_style_profile',
  {
    title: 'Save a custom style profile',
    description:
      'Save a named custom style (for example, a creator\'s editing style you described or analyzed) on top of a base skill, then use it by name in run_skill. Stored as JSON under mcp-server/skills/.',
    inputSchema: {
      name: z.string().describe('Profile name, e.g. "alex-hormozi-style". Becomes the skill id.'),
      description: z.string().optional().describe('One-line description of the style.'),
      base_skill: z.string().optional().describe('Built-in skill to start from (default billboard).'),
      look: z.string().optional().describe('Color look (see looks).'),
      camera: z.enum(CAMERA_TYPES).optional().describe('Camera move.'),
      aspect: z.string().optional().describe('Default output aspect, e.g. 9:16.'),
      cut_silences: z.boolean().optional().describe('Whether pause cutting is on by default.'),
      ink: z.string().optional().describe('Dark palette color (#hex).'),
      paper: z.string().optional().describe('Light palette color (#hex).'),
      accent: z.string().optional().describe('Main accent color (#hex); also used for highlights unless overridden.'),
      accent2: z.string().optional().describe('Secondary accent color (#hex).'),
      caption_mode: z.enum(['word', 'karaoke', 'phrase']).optional().describe('Caption mode.'),
      caption_font: z.string().optional().describe('Caption font (installed fonts: Anton, Archivo Black, Bebas Neue, Inter, Space Grotesk).'),
      caption_color: z.string().optional().describe('Caption text color (#hex).'),
      caption_highlight: z.string().optional().describe('Active/highlight color (#hex).'),
      caption_box: z.string().optional().describe('Caption box color (#hex), or "none" for outline-only captions.'),
      big_word_font: z.string().optional().describe('Display font for giant word plates.'),
      big_word_color: z.string().optional().describe('Giant word color (#hex).'),
      big_word_plate: z.string().optional().describe('Giant word plate color (#hex), or "none" for outline-only.'),
      big_word_accent: z.string().optional().describe('Accent bar color under giant words (#hex).'),
      big_word_every_seconds: z.number().optional().describe('Spacing between giant words in seconds (default 2.4).'),
      music_volume: z.number().optional().describe('Default music bed volume 0-1.'),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  async (args) => wrap(() => saveStyleProfile(args)),
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  process.stderr.write('ReelForge MCP server ready on stdio\n');
}

main().catch((err) => {
  process.stderr.write(`ReelForge MCP server failed to start: ${err?.stack || err}\n`);
  process.exit(1);
});
