import path from 'node:path';
import { FFMPEG } from './config.js';
import { mustRun, round, clamp } from './util.js';

export function planCuts(duration, silences, { padding = 0.08, minSegment = 0.3, mergeGap = 0.12 } = {}) {
  const kept = [];
  let cursor = 0;
  for (const s of silences.slice().sort((a, b) => a.start - b.start)) {
    if (s.start > cursor) kept.push({ start: cursor, end: s.start });
    cursor = Math.max(cursor, s.end);
  }
  if (cursor < duration) kept.push({ start: cursor, end: duration });

  const padded = kept
    .map((k) => ({ start: Math.max(0, k.start - padding), end: Math.min(duration, k.end + padding) }))
    .filter((k) => k.end > k.start);

  const merged = [];
  for (const seg of padded) {
    const last = merged[merged.length - 1];
    if (last && seg.start <= last.end + mergeGap) last.end = Math.max(last.end, seg.end);
    else merged.push({ ...seg });
  }

  let final = merged.filter((s) => s.end - s.start >= minSegment);
  if (!final.length) final = merged.length ? [merged[0]] : [{ start: 0, end: duration }];
  return final.map((s) => ({ start: round(s.start), end: round(s.end) }));
}

export function cutPoints(segments) {
  const points = [];
  let acc = 0;
  segments.forEach((seg, i) => {
    if (i > 0) points.push(round(acc));
    acc += seg.end - seg.start;
  });
  return points;
}

export function totalDuration(segments) {
  return round(segments.reduce((sum, s) => sum + (s.end - s.start), 0));
}

export function remapTime(t, segments) {
  let acc = 0;
  for (const s of segments) {
    if (t >= s.start && t <= s.end) return acc + (t - s.start);
    acc += s.end - s.start;
  }
  return null;
}

export function remapWords(words, segments) {
  const out = [];
  for (const w of words) {
    let acc = 0;
    let best = null;
    for (const seg of segments) {
      const a = Math.max(w.start, seg.start);
      const b = Math.min(w.end, seg.end);
      const overlap = b - a;
      if (overlap > (best?.overlap ?? 0.02)) {
        best = {
          overlap,
          start: acc + (a - seg.start),
          end: acc + (b - seg.start),
        };
      }
      acc += seg.end - seg.start;
    }
    if (best) {
      out.push({ ...w, start: round(best.start), end: round(Math.max(best.start + 0.05, best.end)) });
    }
  }
  out.sort((a, b) => a.start - b.start);
  return out;
}

export async function renderCut(input, segments, output, { hasAudio, fps = 30 } = {}) {
  const args = ['-y', '-hide_banner', '-loglevel', 'error', '-i', path.resolve(input)];
  const n = segments.length;
  let fc = '';
  segments.forEach((s, i) => {
    fc += `[0:v]trim=start=${s.start}:end=${s.end},setpts=PTS-STARTPTS[v${i}];`;
    if (hasAudio) fc += `[0:a]atrim=start=${s.start}:end=${s.end},asetpts=PTS-STARTPTS[a${i}];`;
  });
  if (hasAudio) {
    fc += segments.map((_, i) => `[v${i}][a${i}]`).join('') + `concat=n=${n}:v=1:a=1[v][a]`;
  } else {
    fc += segments.map((_, i) => `[v${i}]`).join('') + `concat=n=${n}:v=1:a=0[v]`;
  }
  args.push('-filter_complex', fc, '-map', '[v]');
  if (hasAudio) args.push('-map', '[a]');
  args.push(
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p',
  );
  if (hasAudio) args.push('-c:a', 'aac', '-b:a', '192k', '-ar', '48000');
  args.push('-r', String(clamp(fps, 1, 120)), '-movflags', '+faststart', output);
  await mustRun(FFMPEG, args);
  return output;
}

export async function cutWithSilences(input, output, opts = {}) {
  const { probe, detectSilences } = await import('./probe.js');
  const meta = await probe(input);
  if (!meta.hasAudio) {
    return { meta, silences: [], segments: [{ start: 0, end: meta.duration }], cut: false, note: 'No audio track: silence cutting skipped.' };
  }
  const silences = await detectSilences(input, {
    noiseDb: opts.noiseDb ?? opts.silence_db ?? -35,
    minSilence: opts.minSilence ?? opts.min_silence ?? 0.35,
    duration: meta.duration,
  });
  const segments = planCuts(meta.duration, silences, {
    padding: opts.padding ?? 0.08,
    minSegment: opts.minSegment ?? 0.3,
    mergeGap: opts.mergeGap ?? 0.12,
  });
  const kept = totalDuration(segments);
  const removed = round(meta.duration - kept);
  const shouldCut = segments.length > 0 && removed > 0.15 && kept < meta.duration - 0.15;
  if (!shouldCut) {
    return { meta, silences, segments: [{ start: 0, end: meta.duration }], cut: false };
  }
  await renderCut(input, segments, output, { hasAudio: meta.hasAudio, fps: meta.fps || 30 });
  return { meta, silences, segments, cut: true, kept, removed };
}
