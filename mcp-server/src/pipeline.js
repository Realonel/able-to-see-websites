import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FFMPEG, FONTS_DIR } from './config.js';
import { probe, detectSilences } from './probe.js';
import { planCuts, renderCut, remapWords, totalDuration, cutPoints } from './cut.js';
import { cameraChain } from './camera.js';
import { gradeChain } from './grade.js';
import { buildAss, pickBigWords, pickLabels, normalizeTranscript } from './ass.js';
import { mixAudio, SFX_KINDS } from './audio.js';
import { resolveSkill, deepMerge, slugify, saveCustomSkill } from './skills.js';
import { mustRun, parseSrt, escapeFilterPath, round, clamp } from './util.js';
import { transcribeVideo } from './transcribe.js';

const VIDEO_FPS = 30;

const ASPECTS = {
  '9:16': [1080, 1920],
  '16:9': [1920, 1080],
  '1:1': [1080, 1080],
  '4:5': [1080, 1350],
  '4:3': [1440, 1080],
  '3:4': [1080, 1440],
};

export function targetSize(aspect, meta) {
  if (!aspect || aspect === 'source') {
    const even = (n) => Math.max(2, Math.round(n / 2) * 2);
    return { width: even(meta.width), height: even(meta.height), ratio: meta.width / meta.height };
  }
  const dims = ASPECTS[aspect];
  if (!dims) throw new Error(`Unsupported aspect "${aspect}". Use source, 9:16, 16:9, 1:1, 4:5, 4:3 or 3:4.`);
  return { width: dims[0], height: dims[1], ratio: dims[0] / dims[1] };
}

export function defaultOutputPath(inputPath, tag) {
  const abs = path.resolve(inputPath);
  const base = path.basename(abs, path.extname(abs));
  return path.join(path.dirname(abs), `${base}.${tag}.mp4`);
}

function wordsFromSegments(segments) {
  const words = [];
  for (const seg of segments) {
    const tokens = String(seg.text || '').split(/\s+/).filter(Boolean);
    if (!tokens.length) continue;
    const start = Number(seg.start) || 0;
    const span = Math.max(0.1, (Number(seg.end) || start + 0.5) - start);
    const total = tokens.reduce((s, t) => s + t.length + 1, 0);
    let cursor = start;
    for (const t of tokens) {
      const d = ((t.length + 1) / total) * span;
      words.push({ text: t, start: round(cursor), end: round(cursor + d * 0.92) });
      cursor += d;
    }
  }
  return words;
}

function buildVideoGraph({ meta, aspect, target, reframeMode, camera, look, duration }) {
  const W = target.width;
  const H = target.height;
  const inputRatio = meta.width / meta.height;
  const targetRatio = W / H;
  const same = aspect === 'source' || Math.abs(inputRatio - targetRatio) < 0.012;
  const parts = [];
  if (same) {
    parts.push(`[0:v]scale=${W}:${H}:force_original_aspect_ratio=decrease:flags=bicubic,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1[v0]`);
  } else if (reframeMode === 'crop') {
    parts.push(`[0:v]scale=${W}:${H}:force_original_aspect_ratio=increase:flags=bicubic,crop=${W}:${H},setsar=1[v0]`);
  } else {
    parts.push('[0:v]split=2[bgsrc][fgsrc]');
    parts.push(`[bgsrc]scale=${W}:${H}:force_original_aspect_ratio=increase:flags=bicubic,crop=${W}:${H},gblur=sigma=28,eq=brightness=-0.08:saturation=0.9[bg]`);
    parts.push(`[fgsrc]scale=${W}:${H}:force_original_aspect_ratio=decrease:flags=bicubic[fg]`);
    parts.push('[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1[v0]');
  }
  const chain = [cameraChain(camera, { width: W, height: H, fps: VIDEO_FPS, duration })];
  const grade = gradeChain(look);
  if (grade) chain.push(grade);
  chain.push('format=yuv420p');
  parts.push(`[v0]${chain.join(',')}[v]`);
  return { graph: parts.join(';') };
}

function buildCues({ skill, cutPoints: points = [], bigWords = [] }) {
  const sfx = skill.sfx || {};
  const volume = sfx.volume ?? 0.7;
  const raw = [];
  if (sfx.onStart && SFX_KINDS[sfx.onStart]) raw.push({ time: 0.05, kind: sfx.onStart, volume: volume * 0.8 });
  if (sfx.onCut && SFX_KINDS[sfx.onCut]) for (const t of points) raw.push({ time: t, kind: sfx.onCut, volume });
  if (sfx.onBigWord && SFX_KINDS[sfx.onBigWord]) for (const bw of bigWords) raw.push({ time: bw.start, kind: sfx.onBigWord, volume: volume * 0.85 });
  raw.sort((a, b) => a.time - b.time);
  const out = [];
  for (const c of raw) {
    if (out.length && Math.abs(out[out.length - 1].time - c.time) < 0.18) continue;
    out.push({ time: round(c.time), kind: c.kind, volume: round(c.volume, 2) });
  }
  return out.slice(0, 30);
}

export async function runSkill(opts = {}) {
  if (!opts.input_path) throw new Error('input_path is required.');
  const inputPath = path.resolve(opts.input_path);
  if (!fs.existsSync(inputPath)) throw new Error(`Input video not found: ${inputPath}`);
  const skill = await resolveSkill(opts.skill || 'billboard');
  const skip = opts.skip || {};
  const meta = await probe(inputPath);
  const aspect = opts.aspect || skill.aspect || '9:16';
  const target = targetSize(aspect, meta);
  const reframeMode = opts.reframe === 'crop' ? 'crop' : 'blur';
  const outputPath = path.resolve(opts.output_path || defaultOutputPath(inputPath, opts.output_name || skill.id));
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'reelforge-'));
  const notes = [];

  try {
    let segments = [{ start: 0, end: meta.duration }];
    let cutApplied = false;
    let removed = 0;
    let cutPath = inputPath;
    const wantCut = !skip.cut && (opts.cut_silences ?? skill.cut?.enabled ?? true);
    if (wantCut) {
      if (meta.hasAudio) {
        const silences = await detectSilences(inputPath, {
          noiseDb: opts.silence_db ?? skill.cut?.noiseDb ?? -35,
          minSilence: opts.min_silence ?? skill.cut?.minSilence ?? 0.35,
          duration: meta.duration,
        });
        const planned = planCuts(meta.duration, silences, {
          padding: opts.padding ?? skill.cut?.padding ?? 0.08,
        });
        const kept = totalDuration(planned);
        removed = round(meta.duration - kept);
        if (planned.length && removed > 0.15 && kept < meta.duration - 0.15) {
          cutPath = path.join(work, '01_cut.mp4');
          await renderCut(inputPath, planned, cutPath, { hasAudio: meta.hasAudio, fps: meta.fps || VIDEO_FPS });
          segments = planned;
          cutApplied = true;
        } else if (!silences.length) {
          notes.push('No silent gaps were detected, so no cuts were made.');
        }
      } else {
        notes.push('The clip has no audio track, so silence cutting was skipped.');
      }
    }
    const cutMeta = cutApplied ? await probe(cutPath) : meta;
    const duration = round(cutMeta.duration);

    const captionMode = opts.caption_mode ?? skill.captions?.mode ?? 'none';
    const wantCaptions = !skip.captions && opts.captions !== false && captionMode !== 'none';
    const wantBigWords = !skip.graphics && (opts.big_words ?? skill.graphics?.bigWord?.enabled ?? true) !== false;
    const wantLabels = !skip.graphics && (opts.labels ?? skill.graphics?.label?.enabled ?? true) !== false;
    const wantSfx = !skip.sound && (opts.sfx ?? skill.sfx?.enabled ?? true) !== false;
    const musicPath = opts.music_path ? path.resolve(opts.music_path) : null;
    if (musicPath && !fs.existsSync(musicPath)) throw new Error(`Music file not found: ${musicPath}`);
    const wantMusic = Boolean(musicPath) && !skip.sound;
    const camera = skip.camera ? 'none' : opts.camera === undefined ? skill.camera ?? 'none' : opts.camera;
    const look = skip.grade ? 'none' : opts.look === undefined ? skill.look ?? 'none' : opts.look;

    let rawWords = [];
    let transcriptSource = 'none';
    const needText = wantCaptions || wantBigWords || wantLabels;
    if (needText) {
      if (opts.srt_path) {
        const srtAbs = path.resolve(opts.srt_path);
        if (!fs.existsSync(srtAbs)) throw new Error(`SRT file not found: ${srtAbs}`);
        rawWords = wordsFromSegments(parseSrt(fs.readFileSync(srtAbs, 'utf8')));
        transcriptSource = 'srt_file';
      } else if (opts.transcript) {
        const t = opts.transcript;
        if (Array.isArray(t) && t.length && t.every((x) => x && typeof x.text === 'string' && x.word === undefined && /\s/.test(x.text))) {
          rawWords = wordsFromSegments(t);
        } else if (typeof t === 'object' && !Array.isArray(t) && Array.isArray(t.segments) && !Array.isArray(t.words) && t.segments.length) {
          rawWords = wordsFromSegments(t.segments);
        } else {
          rawWords = normalizeTranscript(t, { duration }).words;
        }
        transcriptSource = 'provided';
      } else {
        try {
          const tr = await transcribeVideo(cutPath, { language: opts.language, modelSize: opts.model_size || 'base' });
          rawWords = tr.words || [];
          transcriptSource = 'whisper';
          if (!rawWords.length) notes.push('Auto-transcription found no speech in this clip, so captions and word graphics were skipped.');
        } catch (err) {
          notes.push(`Auto-transcription could not run (${String(err.message).split('\n')[0]}).`);
        }
      }
    }
    const words = remapWords(rawWords, segments).filter((w) => w.start < duration - 0.05);

    const bigCfg = { ...(skill.graphics?.bigWord || {}), enabled: wantBigWords };
    const labelCfg = { ...(skill.graphics?.label || {}), enabled: wantLabels };
    const bigWords = wantBigWords && words.length
      ? pickBigWords(words, duration, { everySeconds: bigCfg.everySeconds, maxWords: bigCfg.maxWords, stopwords: bigCfg.stopwords })
      : [];
    const labels = wantLabels && words.length
      ? pickLabels(words, duration, { maxLabels: labelCfg.maxLabels, minGap: labelCfg.minGap })
      : [];
    const effSkill = {
      ...skill,
      captions: { ...skill.captions, mode: wantCaptions ? captionMode : 'none' },
      graphics: { bigWord: bigCfg, label: labelCfg },
    };

    const { graph } = buildVideoGraph({ meta: cutMeta, aspect, target, reframeMode, camera, look, duration });
    const videoOut = path.join(work, '02_video.mp4');
    await mustRun(FFMPEG, [
      '-y', '-hide_banner', '-loglevel', 'error', '-i', cutPath,
      '-filter_complex', graph, '-map', '[v]', '-map', '0:a?',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '19', '-pix_fmt', 'yuv420p', '-r', String(VIDEO_FPS),
      '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-movflags', '+faststart', videoOut,
    ]);

    let current = videoOut;
    let counts = { captions: 0, bigWords: 0, labels: 0 };
    if (wantCaptions || bigWords.length || labels.length) {
      const built = buildAss({
        width: target.width,
        height: target.height,
        skill: effSkill,
        words: wantCaptions ? words : [],
        bigWords,
        labels,
      });
      counts = built.counts;
      if (counts.captions + counts.bigWords + counts.labels > 0) {
        fs.writeFileSync(path.join(work, 'captions.ass'), built.ass, 'utf8');
        const subsOut = path.join(work, '03_subs.mp4');
        const assFilter = `ass=captions.ass:fontsdir='${escapeFilterPath(FONTS_DIR)}'`;
        await mustRun(FFMPEG, [
          '-y', '-hide_banner', '-loglevel', 'error', '-i', current, '-vf', assFilter,
          '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '19', '-pix_fmt', 'yuv420p',
          '-c:a', 'copy', '-movflags', '+faststart', subsOut,
        ], { cwd: work });
        current = subsOut;
      }
    }

    const cues = wantSfx ? buildCues({ skill, cutPoints: cutApplied ? cutPoints(segments) : [], bigWords }) : [];
    if (cues.length || wantMusic) {
      const audioOut = path.join(work, '04_audio.mp4');
      await mixAudio({
        videoPath: current,
        outputPath: audioOut,
        hasAudio: cutMeta.hasAudio,
        duration,
        cues,
        musicPath: wantMusic ? musicPath : null,
        musicVolume: opts.music_volume ?? skill.music?.volume ?? 0.16,
        duck: skill.music?.duck ?? true,
        workDir: work,
      });
      current = audioOut;
    }

    fs.copyFileSync(current, outputPath);
    const finalMeta = await probe(outputPath);

    return {
      output_path: outputPath,
      skill: { id: skill.id, name: skill.name, custom: Boolean(skill.custom) },
      input: { path: inputPath, duration: meta.duration, width: meta.width, height: meta.height, fps: meta.fps },
      output: {
        duration: finalMeta.duration,
        width: finalMeta.width,
        height: finalMeta.height,
        has_audio: finalMeta.hasAudio,
        size_bytes: finalMeta.sizeBytes,
      },
      aspect,
      reframe: aspect === 'source' || Math.abs(cutMeta.width / cutMeta.height - target.ratio) < 0.012 ? 'fit' : reframeMode,
      layers: {
        cut: { applied: cutApplied, removed_seconds: cutApplied ? removed : 0, segments: cutApplied ? segments : undefined },
        camera: camera === 'none' ? 'none' : typeof camera === 'string' ? camera : camera.type || 'none',
        look,
        captions: {
          mode: wantCaptions ? captionMode : 'none',
          count: counts.captions,
          font: wantCaptions ? effSkill.captions.font : null,
        },
        graphics: { big_words: counts.bigWords, labels: counts.labels },
        sound: {
          sfx: cues.map((c) => ({ time: c.time, kind: c.kind })),
          music: wantMusic ? path.basename(musicPath) : null,
        },
      },
      transcription: { source: transcriptSource, words: words.length },
      notes,
      next_step: `Open ${outputPath} to preview. Re-run run_skill with a different skill or overrides for another style.`,
    };
  } finally {
    try {
      fs.rmSync(work, { recursive: true, force: true });
    } catch {
      // temp cleanup is best-effort
    }
  }
}

export async function analyzeVideo(inputPath, opts = {}) {
  const abs = path.resolve(inputPath);
  if (!fs.existsSync(abs)) throw new Error(`Input video not found: ${abs}`);
  const meta = await probe(abs);
  const report = { ...meta, silences: [], speech_segments: [], cut_plan: null };
  if (!meta.hasAudio) {
    report.note = 'No audio track: silence analysis was skipped.';
    return report;
  }
  const silences = await detectSilences(abs, {
    noiseDb: opts.silence_db ?? -35,
    minSilence: opts.min_silence ?? 0.35,
    duration: meta.duration,
  });
  const plan = planCuts(meta.duration, silences, { padding: opts.padding ?? 0.08 });
  const kept = totalDuration(plan);
  report.silences = silences;
  report.speech_segments = plan;
  report.cut_plan = {
    segments: plan.length,
    kept_seconds: kept,
    removable_seconds: round(meta.duration - kept),
    silence_count: silences.length,
  };
  return report;
}

export async function cutSilences(inputPath, opts = {}) {
  const abs = path.resolve(inputPath);
  if (!fs.existsSync(abs)) throw new Error(`Input video not found: ${abs}`);
  const meta = await probe(abs);
  if (!meta.hasAudio) {
    return {
      input_path: abs,
      output_path: null,
      cut_applied: false,
      note: 'No audio track: silence cutting skipped.',
    };
  }
  const silences = await detectSilences(abs, {
    noiseDb: opts.silence_db ?? -35,
    minSilence: opts.min_silence ?? 0.35,
    duration: meta.duration,
  });
  const segments = planCuts(meta.duration, silences, {
    padding: opts.padding ?? 0.08,
    minSegment: opts.min_segment ?? 0.3,
  });
  const kept = totalDuration(segments);
  const removed = round(meta.duration - kept);
  const shouldCut = segments.length > 1 && removed > 0.15 && kept < meta.duration - 0.15;
  if (!shouldCut) {
    return {
      input_path: abs,
      output_path: null,
      cut_applied: false,
      silences,
      note: 'No removable silence found; the clip was left untouched.',
    };
  }
  const outputPath = path.resolve(opts.output_path || defaultOutputPath(abs, 'cut'));
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  await renderCut(abs, segments, outputPath, { hasAudio: meta.hasAudio, fps: meta.fps || VIDEO_FPS });
  const out = await probe(outputPath);
  return {
    input_path: abs,
    output_path: outputPath,
    cut_applied: true,
    removed_seconds: removed,
    kept_seconds: kept,
    duration_before: meta.duration,
    duration_after: out.duration,
    segments,
    silences,
  };
}

export async function cameraAndLook(inputPath, opts = {}) {
  const abs = path.resolve(inputPath);
  return runSkill({
    input_path: abs,
    output_path: opts.output_path || defaultOutputPath(abs, opts.output_name || 'look'),
    skill: opts.skill || 'billboard',
    aspect: opts.aspect,
    reframe: opts.reframe,
    camera: opts.camera || 'none',
    look: opts.look || 'none',
    skip: { cut: true, captions: true, graphics: true, sound: true },
  });
}

export async function addSound(inputPath, opts = {}) {
  const abs = path.resolve(inputPath);
  if (!fs.existsSync(abs)) throw new Error(`Input video not found: ${abs}`);
  const skill = await resolveSkill(opts.skill || 'billboard');
  const meta = await probe(abs);
  const musicPath = opts.music_path ? path.resolve(opts.music_path) : null;
  if (musicPath && !fs.existsSync(musicPath)) throw new Error(`Music file not found: ${musicPath}`);

  let cues;
  if (Array.isArray(opts.cues)) {
    cues = opts.cues.map((c) => {
      if (!SFX_KINDS[c.kind]) {
        throw new Error(`Unknown sound effect "${c.kind}". Use one of: ${Object.keys(SFX_KINDS).join(', ')}`);
      }
      return { time: clamp(Number(c.time) || 0, 0, meta.duration), kind: c.kind, volume: c.volume ?? 0.7 };
    });
  } else {
    cues = [];
    const sfx = skill.sfx || {};
    if (sfx.onStart && SFX_KINDS[sfx.onStart]) cues.push({ time: 0.05, kind: sfx.onStart, volume: (sfx.volume ?? 0.7) * 0.8 });
    if (meta.hasAudio && sfx.onCut && SFX_KINDS[sfx.onCut]) {
      const silences = await detectSilences(abs, { noiseDb: -35, minSilence: 0.35, duration: meta.duration });
      for (const s of silences) {
        if (s.end > 0.3 && s.end < meta.duration - 0.2) cues.push({ time: round(s.end), kind: sfx.onCut, volume: sfx.volume ?? 0.7 });
      }
    }
  }
  if (!cues.length && !musicPath) {
    throw new Error('Nothing to add: pass music_path and/or cues, or choose a skill with sound effects.');
  }
  const outputPath = path.resolve(opts.output_path || defaultOutputPath(abs, 'sound'));
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'reelforge-sound-'));
  try {
    await mixAudio({
      videoPath: abs,
      outputPath,
      hasAudio: meta.hasAudio,
      duration: meta.duration,
      cues: cues.slice(0, 40),
      musicPath,
      musicVolume: opts.music_volume ?? skill.music?.volume ?? 0.16,
      duck: skill.music?.duck ?? true,
      workDir: work,
    });
  } finally {
    try {
      fs.rmSync(work, { recursive: true, force: true });
    } catch {
      // temp cleanup is best-effort
    }
  }
  const out = await probe(outputPath);
  return {
    output_path: outputPath,
    duration: out.duration,
    sfx: cues.map((c) => ({ time: round(c.time), kind: c.kind })),
    music: musicPath ? path.basename(musicPath) : null,
  };
}

export async function saveStyleProfile(p = {}) {
  if (!p.name) throw new Error('name is required (e.g. "my-influencer-style").');
  const base = await resolveSkill(p.base_skill || 'billboard');
  const overrides = {};
  if (p.look) overrides.look = p.look;
  if (p.camera) overrides.camera = { type: p.camera };
  if (p.aspect) overrides.aspect = p.aspect;
  if (p.cut_silences !== undefined) overrides.cut = { enabled: Boolean(p.cut_silences) };
  const palette = {};
  for (const k of ['ink', 'paper', 'accent', 'accent2']) if (p[k]) palette[k] = p[k];
  if (Object.keys(palette).length) overrides.palette = palette;
  const captions = {};
  if (p.caption_mode) captions.mode = p.caption_mode;
  if (p.caption_font) captions.font = p.caption_font;
  if (p.caption_color) captions.color = p.caption_color;
  if (p.caption_highlight) captions.highlight = p.caption_highlight;
  else if (p.accent) captions.highlight = p.accent;
  if (p.caption_box !== undefined) captions.box = p.caption_box === 'none' ? null : p.caption_box;
  if (Object.keys(captions).length) overrides.captions = captions;
  const bigWord = {};
  if (p.big_word_font) bigWord.font = p.big_word_font;
  if (p.big_word_color) bigWord.color = p.big_word_color;
  if (p.big_word_plate !== undefined) bigWord.plate = p.big_word_plate === 'none' ? null : p.big_word_plate;
  if (p.big_word_accent) bigWord.accent = p.big_word_accent;
  else if (p.accent) bigWord.accent = p.accent;
  if (p.big_word_every_seconds) bigWord.everySeconds = p.big_word_every_seconds;
  if (Object.keys(bigWord).length) overrides.graphics = { bigWord };
  if (p.music_volume !== undefined) overrides.music = { volume: p.music_volume };

  const merged = deepMerge(base, overrides);
  const saved = {
    ...merged,
    id: slugify(p.name),
    name: p.name,
    tagline: p.description || `${p.name}: a custom style based on ${base.name}.`,
    description: p.description || `Custom style based on ${base.name}.`,
    custom: true,
    base_skill: p.base_skill || 'billboard',
  };
  const file = saveCustomSkill(saved);
  return {
    skill: saved.id,
    name: saved.name,
    saved_to: file,
    based_on: base.id,
    summary: {
      look: saved.look,
      camera: saved.camera,
      caption_mode: saved.captions.mode,
      caption_font: saved.captions.font,
      accent: saved.palette.accent,
      cut_silences: saved.cut.enabled !== false,
    },
    next_step: `Call run_skill with skill="${saved.id}" to edit with this style.`,
  };
}
