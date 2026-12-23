import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ffmpegPath from 'ffmpeg-static';
import ffprobeStatic from 'ffprobe-static';

const here = path.dirname(fileURLToPath(import.meta.url));

export const ROOT_DIR = path.resolve(here, '..');
export const FONTS_DIR = path.join(ROOT_DIR, 'assets', 'fonts');
export const SKILLS_DIR = path.join(ROOT_DIR, 'skills');
export const GUIDES_DIR = path.join(ROOT_DIR, 'guides');
export const FFMPEG = process.env.REELFORGE_FFMPEG || ffmpegPath;
export const FFPROBE = process.env.REELFORGE_FFPROBE || ffprobeStatic.path;
export const PYTHON = process.env.REELFORGE_PYTHON || path.join(ROOT_DIR, '.venv', 'bin', 'python');
export const TRANSCRIBE_SCRIPT = path.join(ROOT_DIR, 'scripts', 'transcribe.py');
