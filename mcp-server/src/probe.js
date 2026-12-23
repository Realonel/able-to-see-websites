import path from 'node:path';
import { FFMPEG, FFPROBE } from './config.js';
import { mustRun, run, round } from './util.js';

export async function probe(file) {
  const abs = path.resolve(file);
  const { stdout } = await mustRun(FFPROBE, [
    '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', abs,
  ]);
  const info = JSON.parse(stdout);
  const streams = info.streams || [];
  const video = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  const audio = streams.find((s) => s.codec_type === 'audio');
  if (!video) throw new Error(`No video stream found in ${abs}`);

  let width = Number(video.width) || 0;
  let height = Number(video.height) || 0;
  const rotation = Number(
    video.tags?.rotate || video.side_data_list?.find((d) => d.rotation !== undefined)?.rotation || 0,
  );
  if (Math.abs(rotation) === 90 || Math.abs(rotation) === 270) [width, height] = [height, width];

  const fpsRaw = String(video.avg_frame_rate || video.r_frame_rate || '30/1');
  const [num, den] = fpsRaw.split('/').map(Number);
  let fps = den ? num / den : 30;
  if (!isFinite(fps) || fps <= 0) fps = 30;

  const durationRaw = Number(info.format?.duration ?? video.duration ?? 0);
  const duration = isFinite(durationRaw) ? durationRaw : 0;

  return {
    path: abs,
    duration: round(duration),
    width,
    height,
    fps: round(fps, 3),
    hasAudio: Boolean(audio),
    videoCodec: video.codec_name || null,
    audioCodec: audio?.codec_name || null,
    audioChannels: audio?.channels || 0,
    sizeBytes: Number(info.format?.size || 0),
  };
}

export async function detectSilences(file, { noiseDb = -35, minSilence = 0.35, duration } = {}) {
  const abs = path.resolve(file);
  const res = await run(FFMPEG, [
    '-hide_banner', '-nostats', '-i', abs,
    '-vn', '-af', `silencedetect=noise=${noiseDb}dB:d=${minSilence}`,
    '-f', 'null', '-',
  ]);
  const silences = [];
  let cur = null;
  for (const line of res.stderr.split('\n')) {
    let m = line.match(/silence_start:\s*(-?[\d.]+)/);
    if (m) {
      cur = { start: Math.max(0, Number(m[1])) };
      continue;
    }
    m = line.match(/silence_end:\s*([\d.]+)/);
    if (m && cur) {
      cur.end = Number(m[1]);
      silences.push(cur);
      cur = null;
    }
  }
  if (cur) silences.push({ start: cur.start, end: duration ?? cur.start });
  if (!res.stderr.includes('silence_start')) {
    if (res.code !== 0) {
      const err = new Error('Silence detection failed (does the file have an audio track?)');
      err.stderr = res.stderr;
      throw err;
    }
    return [];
  }
  const limit = duration ?? Infinity;
  return silences
    .map((s) => ({ start: round(Math.max(0, s.start)), end: round(Math.min(limit, s.end)) }))
    .filter((s) => s.end - s.start > 0.02);
}
