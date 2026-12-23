import fs from 'node:fs';
import path from 'node:path';
import { PYTHON, TRANSCRIBE_SCRIPT } from './config.js';
import { run } from './util.js';

export function transcriptionAvailable() {
  return fs.existsSync(PYTHON) && fs.existsSync(TRANSCRIBE_SCRIPT);
}

export function transcriptionHint() {
  return 'Local transcription is not installed. Install it with: cd mcp-server && python3 -m venv .venv && .venv/bin/pip install faster-whisper — or pass a transcript or srt_path instead.';
}

export async function transcribeVideo(inputPath, { language, modelSize = 'base' } = {}) {
  if (!transcriptionAvailable()) throw new Error(transcriptionHint());
  const abs = path.resolve(inputPath);
  const args = [TRANSCRIBE_SCRIPT, abs, '--model', modelSize];
  if (language) args.push('--language', language);
  const res = await run(PYTHON, args, {
    env: { ...process.env, PYTHONWARNINGS: 'ignore', HF_HUB_DISABLE_PROGRESS_BARS: '1', OMP_NUM_THREADS: process.env.OMP_NUM_THREADS || '4' },
  });
  if (res.code !== 0) {
    const tail = res.stderr.split('\n').filter(Boolean).slice(-6).join(' ');
    throw new Error(`Transcription failed: ${tail || 'unknown error'}`);
  }
  const text = res.stdout;
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end === -1) throw new Error('Transcription returned no data.');
  const parsed = JSON.parse(text.slice(start, end + 1));
  return {
    language: parsed.language || null,
    language_probability: parsed.language_probability ?? null,
    text: parsed.text || '',
    segments: parsed.segments || [],
    words: parsed.words || [],
  };
}
