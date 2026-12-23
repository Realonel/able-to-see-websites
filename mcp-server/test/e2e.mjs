import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import ffmpegPath from 'ffmpeg-static';
import ffprobeStatic from 'ffprobe-static';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverPath = path.resolve(here, '..', 'src', 'index.js');
const work = fs.mkdtempSync(path.join(here, '.work-'));
const profilesDir = path.resolve(here, '..', 'skills');
const createdProfile = path.join(profilesDir, 'e2e-test-style.json');

function ffmpeg(args) {
  const res = spawnSync(ffmpegPath, ['-y', '-hide_banner', '-loglevel', 'error', ...args], { encoding: 'utf8' });
  if (res.status !== 0) throw new Error(`ffmpeg failed: ${res.stderr}`);
}

function probe(file) {
  const res = spawnSync(ffprobeStatic.path, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file], { encoding: 'utf8' });
  if (res.status !== 0) throw new Error(`ffprobe failed: ${res.stderr}`);
  const info = JSON.parse(res.stdout);
  const v = info.streams.find((s) => s.codec_type === 'video');
  const a = info.streams.find((s) => s.codec_type === 'audio');
  return { duration: Number(info.format.duration), width: v.width, height: v.height, hasAudio: Boolean(a) };
}

let failures = 0;
function check(label, cond, detail = '') {
  if (cond) {
    console.log(`PASS ${label}${detail ? ` (${detail})` : ''}`);
  } else {
    failures += 1;
    console.log(`FAIL ${label}${detail ? ` (${detail})` : ''}`);
  }
}

// --- fixture: 12s 720x1280 clip with tone in 0-2.5s, 4.5-7s, 9.5-12s and silence between ---
const sample = path.join(work, 'sample.mp4');
ffmpeg([
  '-f', 'lavfi', '-i', 'testsrc2=size=720x1280:rate=30:duration=12',
  '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000:duration=12',
  '-filter_complex', "[1:a]volume='if(between(t,0,2.5)+between(t,4.5,7)+between(t,9.5,12),0.45,0)':eval=frame[a]",
  '-map', '0:v', '-map', '[a]', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
  '-c:a', 'aac', '-b:a', '160k', '-shortest', sample,
]);
const music = path.join(work, 'music.wav');
ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=48000:duration=8', '-ac', '2', music]);

const phrases = [
  ['stop scrolling through your feed', 0.15, 2.4],
  ['this one edit changed everything', 4.65, 6.9],
  ['try reelforge in claude today', 9.65, 11.9],
];
const words = [];
for (const [text, start, end] of phrases) {
  const tokens = text.split(' ');
  const span = end - start;
  tokens.forEach((t, i) => {
    const w0 = start + (span * i) / tokens.length;
    const w1 = start + (span * (i + 1)) / tokens.length;
    words.push({ text: t, start: Math.round(w0 * 1000) / 1000, end: Math.round((w1 - 0.03) * 1000) / 1000 });
  });
}
const srtPath = path.join(work, 'sample.srt');
const srtTime = (s) => {
  const ms = Math.round(s * 1000);
  const h = String(Math.floor(ms / 3600000)).padStart(2, '0');
  const m = String(Math.floor((ms % 3600000) / 60000)).padStart(2, '0');
  const sec = String(Math.floor((ms % 60000) / 1000)).padStart(2, '0');
  return `${h}:${m}:${sec},${String(ms % 1000).padStart(3, '0')}`;
};
fs.writeFileSync(
  srtPath,
  phrases.map(([text, start, end], i) => `${i + 1}\n${srtTime(start)} --> ${srtTime(end)}\n${text}\n`).join('\n'),
);

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [serverPath],
  env: { ...process.env },
  stderr: 'pipe',
});
const client = new Client({ name: 'reelforge-e2e', version: '0.1.0' });

async function call(name, args) {
  const res = await client.callTool({ name, arguments: args });
  const text = res.content?.[0]?.text || '';
  if (res.isError) throw new Error(`${name} failed: ${text}`);
  return JSON.parse(text);
}

try {
  await client.connect(transport);
  console.log(`work dir: ${work}`);

  const { tools } = await client.listTools();
  const names = tools.map((t) => t.name).sort();
  const expected = ['add_captions', 'add_graphics', 'add_sound', 'analyze_video', 'camera_and_look', 'cut_silences', 'get_guide', 'list_guides', 'list_skills', 'run_skill', 'save_style_profile', 'transcribe_video'];
  check('all 12 tools registered', names.length === expected.length && expected.every((n) => names.includes(n)), names.join(', '));

  const skills = await call('list_skills', {});
  check('list_skills returns 9 presets', skills.skills.filter((s) => !s.custom).length === 9, skills.skills.map((s) => s.id).join(', '));
  check('list_skills includes bundled custom profiles', ['bauhaus', 'hud-fui', 'pastel-blotch'].every((id) => skills.skills.some((s) => s.id === id && s.custom)), skills.skills.map((s) => s.id).join(', '));

  const guideList = await call('list_guides', {});
  check('list_guides returns 33 guides', guideList.guides.length === 33 && guideList.guides.some((g) => g.id === 'teardown') && guideList.guides.some((g) => g.id === 'mg-styles/09-bauhaus'), `${guideList.guides.length} guides`);
  const guide = await call('get_guide', { id: 'teardown' });
  check('get_guide reads a guide', guide.id === 'teardown' && typeof guide.content === 'string' && guide.content.includes('name: teardown'), `${guide.content.length} chars`);
  const blocked = await client.callTool({ name: 'get_guide', arguments: { id: '../../package.json' } });
  check('get_guide blocks path traversal', blocked.isError === true, blocked.content?.[0]?.text?.slice(0, 80) || '');

  const analysis = await call('analyze_video', { input_path: sample });
  check('analyze_video probes file', analysis.width === 720 && analysis.height === 1280 && Math.abs(analysis.duration - 12) < 0.2);
  check('analyze_video finds silences', analysis.silences.length >= 2 && analysis.cut_plan.removable_seconds > 2, JSON.stringify(analysis.cut_plan));

  const cut = await call('cut_silences', { input_path: sample, output_path: path.join(work, 'cut.mp4') });
  const cutMeta = probe(cut.output_path);
  check('cut_silences removes pauses', cut.cut_applied && cutMeta.duration > 5.5 && cutMeta.duration < 8.5, `duration ${cutMeta.duration}`);

  const run1 = await call('run_skill', {
    input_path: sample,
    skill: 'aurora',
    transcript: words,
    output_path: path.join(work, 'aurora.mp4'),
  });
  const meta1 = probe(run1.output_path);
  check('run_skill aurora output', meta1.width === 1080 && meta1.height === 1920 && meta1.hasAudio, `${meta1.width}x${meta1.height} ${meta1.duration}s`);
  check('run_skill aurora cuts pauses', run1.layers.cut.applied && meta1.duration > 5.5 && meta1.duration < 8.5, `removed ${run1.layers.cut.removed_seconds}s`);
  check('run_skill aurora renders captions + graphics', run1.layers.captions.count > 0 && run1.layers.graphics.big_words > 0 && run1.layers.graphics.labels > 0, JSON.stringify(run1.layers.captions) + ' ' + JSON.stringify(run1.layers.graphics));
  check('run_skill aurora adds sfx', run1.layers.sound.sfx.length > 0, `${run1.layers.sound.sfx.length} cues`);

  const run2 = await call('run_skill', {
    input_path: sample,
    skill: 'billboard',
    transcript: words,
    music_path: music,
    aspect: '1:1',
    reframe: 'crop',
    output_path: path.join(work, 'billboard.mp4'),
  });
  const meta2 = probe(run2.output_path);
  check('run_skill billboard + music + 1:1', meta2.width === 1080 && meta2.height === 1080 && run2.layers.sound.music === 'music.wav', `${meta2.width}x${meta2.height} music=${run2.layers.sound.music}`);

  const run3 = await call('run_skill', {
    input_path: sample,
    skill: 'vox-collage',
    transcript: words,
    output_path: path.join(work, 'vox.mp4'),
  });
  check('run_skill vox-collage skips cuts and camera', !run3.layers.cut.applied && run3.layers.camera === 'none', `camera=${run3.layers.camera} cut=${run3.layers.cut.applied}`);

  const caps = await call('add_captions', {
    input_path: sample,
    srt_path: srtPath,
    skill: 'layercut',
    caption_mode: 'phrase',
    aspect: 'source',
    output_path: path.join(work, 'captions.mp4'),
  });
  const metaC = probe(caps.output_path);
  check('add_captions from srt keeps source size', metaC.width === 720 && metaC.height === 1280 && caps.layers.captions.count > 0 && caps.layers.cut.applied === false, `${caps.layers.captions.count} captions`);

  const gfx = await call('add_graphics', {
    input_path: sample,
    transcript: words,
    skill: 'retro',
    aspect: 'source',
    output_path: path.join(work, 'graphics.mp4'),
  });
  check('add_graphics adds words + labels, no captions', gfx.layers.graphics.big_words > 0 && gfx.layers.graphics.labels > 0 && gfx.layers.captions.count === 0, JSON.stringify(gfx.layers.graphics));

  const look = await call('camera_and_look', {
    input_path: sample,
    camera: 'shake',
    look: 'retro',
    aspect: '16:9',
    reframe: 'crop',
    output_path: path.join(work, 'look.mp4'),
  });
  const metaL = probe(look.output_path);
  check('camera_and_look reframes to 16:9', metaL.width === 1920 && metaL.height === 1080 && look.layers.camera === 'shake' && look.layers.look === 'retro');

  const snd = await call('add_sound', {
    input_path: sample,
    music_path: music,
    cues: [{ time: 1, kind: 'whoosh' }, { time: 2.5, kind: 'pop', volume: 0.6 }],
    output_path: path.join(work, 'sound.mp4'),
  });
  check('add_sound mixes cues + music', snd.sfx.length === 2 && snd.music === 'music.wav');

  const profile = await call('save_style_profile', {
    name: 'e2e-test-style',
    base_skill: 'aurora',
    description: 'Temporary profile created by the e2e test',
    accent: '#FF5500',
    caption_mode: 'word',
  });
  check('save_style_profile writes file', profile.skill === 'e2e-test-style' && fs.existsSync(profile.saved_to));
  const run4 = await call('run_skill', {
    input_path: sample,
    skill: 'e2e-test-style',
    transcript: words,
    output_path: path.join(work, 'custom.mp4'),
  });
  check('run_skill uses custom profile', run4.skill.custom === true && run4.layers.captions.mode === 'word', JSON.stringify(run4.skill));

  // frame grabs for visual check
  const frame1 = path.join(work, 'frame-aurora-0.7.png');
  ffmpeg(['-ss', '0.7', '-i', run1.output_path, '-frames:v', '1', frame1]);
  const frame2 = path.join(work, 'frame-retro-1.2.png');
  ffmpeg(['-ss', '1.2', '-i', gfx.output_path, '-frames:v', '1', frame2]);
  const frame3 = path.join(work, 'frame-captions-0.9.png');
  ffmpeg(['-ss', '0.9', '-i', caps.output_path, '-frames:v', '1', frame3]);
  console.log('visual-check frames captured');
} catch (err) {
  failures += 1;
  console.error('E2E ERROR:', err?.stack || err);
} finally {
  try {
    await client.close();
  } catch {
    // already closed
  }
  try {
    if (fs.existsSync(createdProfile)) fs.unlinkSync(createdProfile);
  } catch {
    // best-effort cleanup of the test profile
  }
  try {
    if (fs.existsSync(work)) fs.rmSync(work, { recursive: true, force: true });
  } catch {
    // best-effort cleanup of the temporary workspace
  }
}

console.log(failures === 0 ? 'E2E RESULT: ALL PASSED' : `E2E RESULT: ${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
