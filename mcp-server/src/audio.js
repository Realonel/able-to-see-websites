import path from 'node:path';
import fs from 'node:fs';
import { FFMPEG } from './config.js';
import { mustRun, round, clamp } from './util.js';

export const SFX_KINDS = {
  whoosh: {
    inputs: ['-f', 'lavfi', '-i', 'anoisesrc=d=0.55:c=pink:r=48000:a=0.7'],
    af: 'highpass=f=350,lowpass=f=4200,afade=t=in:st=0:d=0.22,afade=t=out:st=0.24:d=0.3,volume=0.75',
    duration: 0.55,
  },
  pop: {
    inputs: ['-f', 'lavfi', '-i', 'sine=frequency=640:duration=0.16:sample_rate=48000'],
    af: 'afade=t=out:st=0.015:d=0.14,volume=1.1',
    duration: 0.16,
  },
  impact: {
    inputs: ['-f', 'lavfi', '-i', 'sine=frequency=62:duration=0.55:sample_rate=48000'],
    af: 'afade=t=out:st=0.02:d=0.5,volume=1.8',
    duration: 0.55,
  },
  riser: {
    inputs: ['-f', 'lavfi', '-i', "aevalsrc='sin(2*PI*(180*t+700*t*t))':d=0.7:s=48000"],
    af: 'afade=t=in:st=0:d=0.55,afade=t=out:st=0.55:d=0.15,volume=0.35',
    duration: 0.7,
  },
  blip: {
    inputs: ['-f', 'lavfi', '-i', 'sine=frequency=880:duration=0.07:sample_rate=48000'],
    af: 'afade=t=out:st=0.01:d=0.055,volume=0.7',
    duration: 0.07,
  },
};

export async function synthSfx(kind, outPath) {
  const spec = SFX_KINDS[kind];
  if (!spec) throw new Error(`Unknown sound effect "${kind}". Use one of: ${Object.keys(SFX_KINDS).join(', ')}`);
  await mustRun(FFMPEG, [
    '-y', '-hide_banner', '-loglevel', 'error',
    ...spec.inputs,
    '-af', `${spec.af},aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo`,
    '-ac', '2', '-ar', '48000', '-c:a', 'pcm_s16le', outPath,
  ]);
  return outPath;
}

export async function mixAudio({ videoPath, outputPath, hasAudio, duration, cues = [], musicPath, musicVolume = 0.18, duck = true, workDir }) {
  const kinds = [...new Set(cues.map((c) => c.kind))];
  const sfxPaths = {};
  for (const kind of kinds) {
    const p = path.join(workDir, `sfx_${kind}.wav`);
    if (!fs.existsSync(p)) await synthSfx(kind, p);
    sfxPaths[kind] = p;
  }

  const args = ['-y', '-hide_banner', '-loglevel', 'error', '-i', videoPath];
  let nextIdx = 1;
  let lavfiVoiceIdx = null;
  if (!hasAudio) {
    lavfiVoiceIdx = nextIdx++;
    args.push('-f', 'lavfi', '-t', String(round(duration)), '-i', 'anullsrc=r=48000:cl=stereo');
  }
  const sfxIdx = {};
  for (const kind of kinds) {
    sfxIdx[kind] = nextIdx++;
    args.push('-i', sfxPaths[kind]);
  }
  let musicIdx = null;
  if (musicPath) {
    musicIdx = nextIdx++;
    args.push('-stream_loop', '-1', '-i', path.resolve(musicPath));
  }

  const fmt = 'aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo';
  const parts = [];
  const voiceLabel = hasAudio ? '0:a' : `${lavfiVoiceIdx}:a`;
  parts.push(`[${voiceLabel}]${fmt}[voice]`);

  if (musicIdx !== null) {
    const fadeOutStart = Math.max(0, duration - 0.9);
    parts.push(`[${musicIdx}:a]${fmt},atrim=0:${round(duration)},asetpts=PTS-STARTPTS,volume=${musicVolume},afade=t=in:st=0:d=0.4,afade=t=out:st=${round(fadeOutStart)}:d=0.9[mraw]`);
    if (duck) {
      parts.push('[voice]asplit=2[voiceMain][sc]');
      parts.push('[mraw][sc]sidechaincompress=threshold=0.06:ratio=8:attack=15:release=280:makeup=1[mduck]');
    } else {
      parts.push('[mraw]anull[mduck]');
    }
  }

  const mixLabels = [];
  if (musicIdx !== null) mixLabels.push(duck ? '[voiceMain]' : '[voice]', '[mduck]');
  else mixLabels.push('[voice]');

  cues.slice(0, 40).forEach((cue, i) => {
    if (!(cue.kind in sfxIdx)) return;
    const ms = Math.max(0, Math.round(cue.time * 1000));
    const vol = clamp(cue.volume ?? 0.8, 0, 2);
    parts.push(`[${sfxIdx[cue.kind]}:a]${fmt},volume=${vol},adelay=${ms}|${ms}[s${i}]`);
    mixLabels.push(`[s${i}]`);
  });

  const mixCount = mixLabels.length;
  if (mixCount > 1) {
    parts.push(`${mixLabels.join('')}amix=inputs=${mixCount}:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.93[a]`);
  } else {
    parts.push('[voice]anull[a]');
  }

  args.push('-filter_complex', parts.join(';'), '-map', '0:v:0', '-map', '[a]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart', outputPath);
  await mustRun(FFMPEG, args);
  return outputPath;
}
