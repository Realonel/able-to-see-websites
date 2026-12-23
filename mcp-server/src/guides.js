import fs from 'node:fs';
import path from 'node:path';
import { GUIDES_DIR } from './config.js';

const MD = /\.md$/;

function walk(dir, prefix = '') {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...walk(path.join(dir, entry.name), rel));
    else if (MD.test(entry.name)) out.push(rel);
  }
  return out.sort();
}

export function listGuides() {
  if (!fs.existsSync(GUIDES_DIR)) return [];
  return walk(GUIDES_DIR).map((rel) => {
    const full = path.join(GUIDES_DIR, rel);
    const text = fs.readFileSync(full, 'utf8');
    const firstHeading = text.match(/^#\s+(.+)$/m);
    return {
      id: rel.replace(MD, ''),
      file: rel,
      title: firstHeading ? firstHeading[1].trim() : rel,
      chars: text.length,
    };
  });
}

export function getGuide(id) {
  const rel = String(id || '').replace(/\.\./g, '').replace(MD, '');
  const full = path.join(GUIDES_DIR, `${rel}.md`);
  if (!fs.existsSync(full) || !full.startsWith(GUIDES_DIR)) {
    const names = listGuides().map((g) => g.id).join(', ');
    throw new Error(`Unknown guide "${id}". Available guides: ${names}`);
  }
  return fs.readFileSync(full, 'utf8');
}
