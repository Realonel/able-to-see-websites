import fs from 'node:fs';
import path from 'node:path';
import { SKILLS_DIR } from './config.js';

const DEFAULTS = {
  aspect: '9:16',
  look: 'clean',
  camera: { type: 'slow-zoom', zoom: 0.08 },
  cut: { enabled: true, noiseDb: -35, minSilence: 0.35, padding: 0.08 },
  palette: { ink: '#0B0B0F', paper: '#F5F1E8', accent: '#FFD400', accent2: '#5B8CFF' },
  captions: {
    mode: 'word',
    font: 'Anton',
    size: 96,
    uppercase: true,
    color: '#FFFFFF',
    highlight: '#FFD400',
    box: '#111114',
    boxOpacity: 0.9,
    outline: '#000000',
    outlineWidth: 4,
    position: 'low',
    maxWords: 4,
  },
  graphics: {
    bigWord: {
      enabled: true,
      font: 'Archivo Black',
      size: 210,
      color: '#F5F1E8',
      plate: '#111114',
      plateOpacity: 0.9,
      platePadding: 0.12,
      accent: '#FFD400',
      position: 'upper',
      uppercase: true,
      everySeconds: 2.4,
      maxWords: 14,
      outline: '#111114',
      outlineWidth: 6,
    },
    label: {
      enabled: true,
      font: 'Inter',
      size: 36,
      color: '#0B0B0F',
      box: '#FFD400',
      boxOpacity: 0.95,
      position: 'mid',
      maxLabels: 4,
      minGap: 4.0,
    },
  },
  sfx: { enabled: true, onStart: 'impact', onCut: 'whoosh', onBigWord: 'pop', volume: 0.7 },
  music: { volume: 0.16, duck: true },
};

const PRESETS = [
  {
    id: 'billboard',
    name: 'Billboard',
    tagline: 'Giant word plates, hard punch-ins, single-word captions.',
    description:
      'The loudest style: pause cutting, a giant uppercase word plate on the beat, one-word captions in a dark box, yellow accents and a punch-in every 1.8 seconds.',
    look: 'clean',
    camera: { type: 'punch', period: 1.8, amount: 0.06 },
    palette: { ink: '#0B0B0F', paper: '#F5F1E8', accent: '#FFD400', accent2: '#FF7A1A' },
    captions: { mode: 'word', font: 'Anton', size: 100, color: '#FFFFFF', highlight: '#FFD400', box: '#111114', boxOpacity: 0.9, position: 'low' },
    graphics: {
      bigWord: { font: 'Archivo Black', size: 214, color: '#F5F1E8', plate: '#111114', accent: '#FFD400', position: 'upper', everySeconds: 2.2 },
      label: { font: 'Inter', size: 36, color: '#0B0B0F', box: '#FFD400' },
    },
    sfx: { onStart: 'impact', onCut: 'whoosh', onBigWord: 'pop', volume: 0.75 },
    music: { volume: 0.14, duck: true },
  },
  {
    id: 'layercut',
    name: 'Layercut',
    tagline: 'Mint lower-thirds, phrase captions, clean push-ins.',
    description:
      'A tidy explainer look: slow push-in, cool grade, mint lower-third labels, phrase captions in a dark box and a Bebas Neue display plate.',
    look: 'cool',
    camera: { type: 'slow-zoom', zoom: 0.08 },
    palette: { ink: '#0E1116', paper: '#F1F5F4', accent: '#35E0A1', accent2: '#3B82F6' },
    captions: { mode: 'phrase', font: 'Inter', size: 62, uppercase: false, color: '#FFFFFF', highlight: '#35E0A1', box: '#0E1116', boxOpacity: 0.88, position: 'low', maxWords: 5 },
    graphics: {
      bigWord: { font: 'Bebas Neue', size: 200, color: '#FFFFFF', plate: '#0E1116', accent: '#35E0A1', position: 'top', everySeconds: 3.2 },
      label: { font: 'Inter', size: 36, color: '#0E1116', box: '#35E0A1' },
    },
    sfx: { onStart: 'impact', onCut: 'blip', onBigWord: 'pop', volume: 0.6 },
    music: { volume: 0.16, duck: true },
  },
  {
    id: 'spiral',
    name: 'Spiral',
    tagline: 'Violet plates, karaoke captions, soft push-in.',
    description:
      'Dreamy violet grade with lavender karaoke captions in a deep-violet box and tall Archivo Black word plates.',
    look: 'violet',
    camera: { type: 'slow-zoom', zoom: 0.07 },
    palette: { ink: '#0D0B1F', paper: '#EDEBFF', accent: '#B49CFF', accent2: '#7C5CFF' },
    captions: { mode: 'karaoke', font: 'Space Grotesk', size: 68, uppercase: false, color: '#EDEBFF', highlight: '#B49CFF', box: '#1B1536', boxOpacity: 0.86, position: 'low', maxWords: 5 },
    graphics: {
      bigWord: { font: 'Archivo Black', size: 190, color: '#EDEBFF', plate: '#2A2154', accent: '#B49CFF', position: 'upper', everySeconds: 2.8 },
      label: { font: 'Space Grotesk', size: 34, color: '#EDEBFF', box: '#4A3AA8' },
    },
    sfx: { onStart: 'riser', onCut: 'whoosh', onBigWord: 'pop', volume: 0.6 },
    music: { volume: 0.2, duck: true },
  },
  {
    id: 'vox-collage',
    name: 'Vox Collage',
    tagline: 'Paper-cream story cards, no camera moves, no cuts.',
    description:
      'A story-first collage look: pause cutting off, no camera motion, paper-toned grade, cream label cards and Bebas Neue cut-out headlines.',
    look: 'paper',
    camera: { type: 'none' },
    cut: { enabled: false, noiseDb: -35, minSilence: 0.35, padding: 0.08 },
    palette: { ink: '#14120E', paper: '#EFE7D6', accent: '#E4572E', accent2: '#2F5D8A' },
    captions: { mode: 'phrase', font: 'Inter', size: 58, uppercase: false, color: '#14120E', highlight: '#E4572E', box: '#EFE7D6', boxOpacity: 0.95, position: 'low', maxWords: 5 },
    graphics: {
      bigWord: { font: 'Bebas Neue', size: 210, color: '#14120E', plate: '#EFE7D6', plateOpacity: 0.96, accent: '#E4572E', position: 'top', everySeconds: 3.5 },
      label: { font: 'Inter', size: 34, color: '#FFF7E8', box: '#2F5D8A' },
    },
    sfx: { onStart: null, onCut: 'blip', onBigWord: 'pop', volume: 0.6 },
    music: { volume: 0.18, duck: true },
  },
  {
    id: 'eclipse',
    name: 'Eclipse',
    tagline: 'Electric blue type, hard punch-ins, bold captions.',
    description:
      'High-contrast night look with electric-blue display plates, a hard punch-in every 1.4 seconds and heavy single-word captions on a near-black box.',
    look: 'high-contrast',
    camera: { type: 'punch', period: 1.4, amount: 0.075 },
    palette: { ink: '#050914', paper: '#EAF1FF', accent: '#3B7BFF', accent2: '#6FA0FF' },
    captions: { mode: 'word', font: 'Anton', size: 108, color: '#EAF1FF', highlight: '#3B7BFF', box: '#050914', boxOpacity: 0.92, position: 'low' },
    graphics: {
      bigWord: { font: 'Archivo Black', size: 220, color: '#3B7BFF', plate: '#050914', accent: '#6FA0FF', position: 'upper', everySeconds: 2.0 },
      label: { font: 'Inter', size: 36, color: '#050914', box: '#3B7BFF' },
    },
    sfx: { onStart: 'impact', onCut: 'whoosh', onBigWord: 'pop', volume: 0.8 },
    music: { volume: 0.15, duck: true },
  },
  {
    id: 'explainer',
    name: 'Explainer',
    tagline: 'Cream paper board, numbered labels, calm pacing.',
    description:
      'A warm paper look for teaching clips: slight push-in, cream caption cards, mustard headline plates and green step labels.',
    look: 'paper',
    camera: { type: 'slow-zoom', zoom: 0.05 },
    palette: { ink: '#1E1B16', paper: '#F7F1E3', accent: '#F2B33D', accent2: '#3E7C59' },
    captions: { mode: 'phrase', font: 'Space Grotesk', size: 62, uppercase: false, color: '#1E1B16', highlight: '#F2B33D', box: '#F7F1E3', boxOpacity: 0.95, position: 'low', maxWords: 6 },
    graphics: {
      bigWord: { font: 'Bebas Neue', size: 190, color: '#1E1B16', plate: '#F2B33D', plateOpacity: 0.96, accent: '#3E7C59', position: 'top', everySeconds: 3.4 },
      label: { font: 'Space Grotesk', size: 34, color: '#FFF9EC', box: '#3E7C59' },
    },
    sfx: { onStart: null, onCut: 'blip', onBigWord: 'pop', volume: 0.5 },
    music: { volume: 0.14, duck: true },
  },
  {
    id: 'wine',
    name: 'Wine',
    tagline: 'Wine-red studio, gold accents, single-word captions.',
    description:
      'A rich wine-red look with a soft vignette, cream single-word captions in a deep-wine box and gold display plates.',
    look: 'wine',
    camera: { type: 'handheld' },
    palette: { ink: '#22070E', paper: '#F4E3C8', accent: '#D8A24A', accent2: '#8E2C40' },
    captions: { mode: 'word', font: 'Anton', size: 98, color: '#F4E3C8', highlight: '#D8A24A', box: '#3A0D18', boxOpacity: 0.9, position: 'low' },
    graphics: {
      bigWord: { font: 'Archivo Black', size: 206, color: '#F4E3C8', plate: '#3A0D18', accent: '#D8A24A', position: 'upper', everySeconds: 2.4 },
      label: { font: 'Inter', size: 36, color: '#2A0A12', box: '#D8A24A' },
    },
    sfx: { onStart: 'impact', onCut: 'whoosh', onBigWord: 'pop', volume: 0.65 },
    music: { volume: 0.16, duck: true },
  },
  {
    id: 'aurora',
    name: 'Aurora',
    tagline: 'Gold word plates, gold karaoke captions, warm grade.',
    description:
      'A warm editorial look: gold karaoke captions in a deep-teal box, gold Archivo Black word plates and a warm-gold grade.',
    look: 'warm-gold',
    camera: { type: 'slow-zoom', zoom: 0.09 },
    palette: { ink: '#0A1014', paper: '#FAF3E3', accent: '#E8C468', accent2: '#2E6E73' },
    captions: { mode: 'karaoke', font: 'Anton', size: 96, color: '#FAF3E3', highlight: '#E8C468', box: '#0E1A1E', boxOpacity: 0.86, position: 'low', maxWords: 4 },
    graphics: {
      bigWord: { font: 'Archivo Black', size: 220, color: '#E8C468', plate: '#0E1A1E', accent: '#FAF3E3', position: 'upper', everySeconds: 2.4 },
      label: { font: 'Inter', size: 36, color: '#0A1014', box: '#E8C468' },
    },
    sfx: { onStart: 'impact', onCut: 'whoosh', onBigWord: 'pop', volume: 0.65 },
    music: { volume: 0.16, duck: true },
  },
  {
    id: 'retro',
    name: 'Retro',
    tagline: 'Grain, neon pink and cyan, 80s poster energy.',
    description:
      'Film grain, a heavy vignette and neon pink and cyan plates: high-energy single-word captions in a hot-pink box and Bebas Neue headlines.',
    look: 'retro',
    camera: { type: 'shake' },
    palette: { ink: '#120A24', paper: '#FFF3D6', accent: '#FF3D9A', accent2: '#2EE6FF' },
    captions: { mode: 'word', font: 'Bebas Neue', size: 112, color: '#FFF3D6', highlight: '#2EE6FF', box: '#FF3D9A', boxOpacity: 0.95, position: 'low' },
    graphics: {
      bigWord: { font: 'Bebas Neue', size: 240, color: '#2EE6FF', plate: '#FF3D9A', accent: '#FFF3D6', position: 'upper', everySeconds: 2.0 },
      label: { font: 'Inter', size: 36, color: '#120A24', box: '#2EE6FF' },
    },
    sfx: { onStart: 'impact', onCut: 'whoosh', onBigWord: 'pop', volume: 0.8 },
    music: { volume: 0.18, duck: true },
  },
];

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

export function deepMerge(base, extra) {
  if (!isPlainObject(extra)) return extra === undefined ? base : extra;
  const out = isPlainObject(base) ? { ...base } : {};
  for (const [k, v] of Object.entries(extra)) {
    if (v === undefined) continue;
    out[k] = isPlainObject(v) && isPlainObject(out[k]) ? deepMerge(out[k], v) : v;
  }
  return out;
}

export function slugify(name) {
  return String(name).trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function customSkills() {
  if (!fs.existsSync(SKILLS_DIR)) return [];
  const out = [];
  for (const file of fs.readdirSync(SKILLS_DIR)) {
    if (!file.endsWith('.json')) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(SKILLS_DIR, file), 'utf8'));
      const id = slugify(parsed.id || file.replace(/\.json$/, ''));
      out.push({ ...parsed, id, custom: true });
    } catch {
      // ignore broken profile files
    }
  }
  return out;
}

export function listSkills() {
  const base = PRESETS.map((p) => ({ ...deepMerge(DEFAULTS, p), custom: false }));
  return [...base, ...customSkills()];
}

export async function resolveSkill(name) {
  const key = slugify(name || 'billboard');
  const customs = customSkills();
  const own = customs.find((c) => c.id === key || slugify(c.name || '') === key);
  if (own) {
    const { base_skill, overrides, ...rest } = own;
    const basePreset = PRESETS.find((p) => p.id === slugify(base_skill || rest.id || 'billboard'));
    return { ...deepMerge(DEFAULTS, basePreset || {}), ...rest };
  }
  const preset = PRESETS.find((p) => p.id === key || slugify(p.name) === key);
  if (!preset) {
    const names = [...PRESETS.map((p) => p.id), ...customs.map((c) => c.id)].join(', ');
    throw new Error(`Unknown skill "${name}". Available skills: ${names}`);
  }
  return { ...deepMerge(DEFAULTS, preset), custom: false };
}

export function saveCustomSkill(profile) {
  const id = slugify(profile.id);
  if (!id) throw new Error('Profile name must contain letters or numbers.');
  fs.mkdirSync(SKILLS_DIR, { recursive: true });
  const file = path.join(SKILLS_DIR, `${id}.json`);
  fs.writeFileSync(file, JSON.stringify({ ...profile, id }, null, 2));
  return file;
}
