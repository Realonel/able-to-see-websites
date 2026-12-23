import { spawn } from 'node:child_process';

export function run(bin, args, { cwd, env, input } = {}) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(bin, args, {
        cwd,
        env: env || process.env,
        stdio: [input !== undefined ? 'pipe' : 'ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      resolve({ code: -1, signal: null, stdout: '', stderr: String(err?.message || err) });
      return;
    }
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
      if (stdout.length > 4e6) stdout = stdout.slice(-2e6);
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
      if (stderr.length > 8e6) stderr = stderr.slice(-4e6);
    });
    child.on('error', (err) => {
      resolve({ code: -1, signal: null, stdout, stderr: `${stderr}\n${err.message}` });
    });
    child.on('close', (code, signal) => {
      resolve({ code: code ?? -1, signal, stdout, stderr });
    });
    if (input !== undefined && child.stdin) child.stdin.end(input);
  });
}

export async function mustRun(bin, args, opts = {}) {
  const res = await run(bin, args, opts);
  if (res.code !== 0) {
    const tail = res.stderr.split('\n').filter(Boolean).slice(-18).join('\n');
    const err = new Error(`${bin.split('/').pop()} failed (code ${res.code}):\n${tail}`);
    err.code = res.code;
    err.stderr = res.stderr;
    err.stdout = res.stdout;
    throw err;
  }
  return res;
}

export function clamp(value, lo, hi) {
  return Math.min(hi, Math.max(lo, value));
}

export function round(value, digits = 3) {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}

export function assTime(seconds) {
  const cs = Math.max(0, Math.round(seconds * 100));
  const h = Math.floor(cs / 360000);
  const m = Math.floor((cs % 360000) / 6000);
  const s = Math.floor((cs % 6000) / 100);
  const c = cs % 100;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(c).padStart(2, '0')}`;
}

export function srtTime(seconds) {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`;
}

export function parseSrt(text) {
  const clean = String(text).replace(/^\uFEFF/, '').replace(/\r/g, '');
  const blocks = clean.split(/\n\s*\n/);
  const out = [];
  for (const block of blocks) {
    const lines = block.split('\n').filter((l) => l.trim().length);
    const idx = lines.findIndex((l) => l.includes('-->'));
    if (idx === -1) continue;
    const m = lines[idx].match(/(\d+:\d+:\d+[,.]\d+)\s*-->\s*(\d+:\d+:\d+[,.]\d+)/);
    if (!m) continue;
    const toSec = (t) => {
      const [hms, ms] = t.replace('.', ',').split(',');
      const [h, mi, se] = hms.split(':').map(Number);
      return h * 3600 + mi * 60 + se + Number(ms) / 1000;
    };
    const content = lines.slice(idx + 1).join(' ').replace(/<[^>]+>/g, '').trim();
    if (content) out.push({ start: toSec(m[1]), end: toSec(m[2]), text: content });
  }
  return out;
}

export function assColor(hex, alpha = 0) {
  const h = String(hex || '#000000').replace('#', '').trim();
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.padEnd(6, '0').slice(0, 6);
  const a = clamp(Math.round(alpha * 255), 0, 255).toString(16).padStart(2, '0');
  const r = full.slice(0, 2);
  const g = full.slice(2, 4);
  const b = full.slice(4, 6);
  return `&H${a}${b}${g}${r}`.toUpperCase();
}

export function assEscapeText(text) {
  return String(text).replace(/\\/g, '\\\\').replace(/\{/g, '\\{').replace(/\}/g, '\\}').replace(/\r?\n/g, '\\N');
}

export function escapeFilterPath(p) {
  return String(p).replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

export function ensureDir(dir) {
  return import('node:fs').then((fs) => fs.mkdirSync(dir, { recursive: true }));
}
