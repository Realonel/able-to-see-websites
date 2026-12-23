import { assTime, assColor, assEscapeText, clamp, round } from './util.js';

const STOPWORDS = new Set(
  `a an the and or but if so of to in on at for with from by is are was were be been being this that these those it its it's i you he she we they me him her us them my your his our their as not no do does did have has had will would can could should just about into over after before than then there here what when where who why how all any some more most very really gonna wanna okay ok yeah yes like right well got get`
    .split(/\s+/),
);

const CAPTION_Y = { low: 0.8, mid: 0.68, center: 0.52, high: 0.3 };
const BIGWORD_Y = { upper: 0.28, top: 0.17, center: 0.44 };
const LABEL_Y = { upper: 0.62, mid: 0.64, low: 0.7 };

function roundRect(size) {
  return Math.round(size);
}

function styleLine({ name, font, size, primary, secondary, outlineColor, outlineAlpha, outlineWidth, backColor, backAlpha, shadow, borderStyle, alignment = 2, marginV = 0, spacing = 0, bold = false }) {
  return `Style: ${name},${font},${roundRect(size)},${assColor(primary)},${assColor(secondary)},${assColor(outlineColor, outlineAlpha)},${assColor(backColor, backAlpha)},${bold ? -1 : 0},0,0,0,100,100,${spacing},0,${borderStyle},${roundRect(outlineWidth)},${roundRect(shadow)},${alignment},0,0,${roundRect(marginV)},1`;
}

function dialogue({ layer = 0, start, end, style, text, name = '' }) {
  return `Dialogue: ${layer},${assTime(start)},${assTime(end)},${style},${name},0,0,0,,${text}`;
}

function groupWords(words, mode, maxWords, maxDur = 2.6) {
  const lines = [];
  let cur = [];
  const flush = () => {
    if (cur.length) lines.push(cur);
    cur = [];
  };
  for (const w of words) {
    const text = String(w.text || '').replace(/\s+/g, ' ').trim();
    if (!text) continue;
    if (mode === 'word') {
      lines.push([{ ...w, text }]);
      continue;
    }
    if (!cur.length) {
      cur.push({ ...w, text });
      continue;
    }
    const first = cur[0];
    const prev = cur[cur.length - 1];
    const gap = w.start - prev.end;
    if (cur.length >= maxWords || w.end - first.start > maxDur || gap > 0.6) flush();
    cur.push({ ...w, text });
  }
  flush();
  return lines;
}

function fitFontSize(baseSize, lines, width, factor) {
  const longest = Math.max(1, ...lines.map((l) => l.length));
  const fitted = Math.floor((0.88 * width) / (factor * longest));
  return Math.max(Math.round(baseSize * 0.45), Math.min(Math.round(baseSize), fitted));
}

function cleanWord(text, keepCaps) {
  let t = String(text).trim().replace(/^[^\p{L}\p{N}]+/u, '').replace(/[.,;:]+$/u, '');
  if (!t) return '';
  return keepCaps ? t : t.toUpperCase();
}

export function pickBigWords(words, totalDuration, { everySeconds = 2.2, maxWords = 10, stopwords = [] } = {}) {
  const stops = new Set([...STOPWORDS, ...stopwords.map((s) => String(s).toLowerCase())]);
  const picked = [];
  let lastStart = -Infinity;
  for (const w of words) {
    const raw = String(w.text || '').replace(/[^\p{L}\p{N}'’]/gu, '').trim();
    if (raw.length < 4) continue;
    const lower = raw.toLowerCase();
    if (stops.has(lower) || /^\d+$/.test(raw)) continue;
    if (w.start < lastStart + everySeconds) continue;
    picked.push({ text: raw, start: w.start });
    lastStart = w.start;
    if (picked.length >= maxWords) break;
  }
  return picked
    .map((p, i) => {
      const next = picked[i + 1]?.start ?? totalDuration;
      const end = Math.max(p.start + 0.6, Math.min(next - 0.05, p.start + 2.2, totalDuration - 0.05));
      return { ...p, end: round(end) };
    })
    .filter((p) => p.end - p.start >= 0.45);
}

export function pickLabels(words, totalDuration, { maxLabels = 4, minGap = 4.0, maxChars = 26 } = {}) {
  const phrases = [];
  let cur = [];
  for (const w of words) {
    const text = String(w.text || '').trim();
    if (!text) continue;
    const prev = cur[cur.length - 1];
    const joined = cur.map((x) => x.text).join(' ');
    if (prev && (w.start - prev.end > 0.55 || `${joined} ${text}`.length > maxChars)) {
      phrases.push(cur);
      cur = [];
    }
    cur.push({ ...w, text });
  }
  if (cur.length) phrases.push(cur);

  const labels = [];
  let lastEnd = -Infinity;
  for (const phrase of phrases) {
    const start = phrase[0].start;
    const end = Math.min(totalDuration, phrase[phrase.length - 1].end + 0.25);
    if (end - start < 0.7) continue;
    if (start < lastEnd + minGap) continue;
    const text = phrase.map((w) => w.text).join(' ').replace(/[.,;:]+$/g, '').trim();
    if (!text) continue;
    labels.push({ text, start: round(start), end: round(Math.min(end, start + 3.2)) });
    lastEnd = start;
    if (labels.length >= maxLabels) break;
  }
  return labels;
}

export function buildAss({ width, height, skill, words = [], bigWords = [], labels = [] }) {
  const scale = Math.min(width, height) / 1080;
  const cap = skill.captions || {};
  const big = skill.graphics?.bigWord || {};
  const lab = skill.graphics?.label || {};
  const mode = cap.mode && cap.mode !== 'none' ? cap.mode : 'none';
  const captionFont = cap.font || 'Anton';
  const captionSize = (cap.size || 92) * scale;
  const bigFont = big.font || 'Archivo Black';
  const bigSize = (big.size || 220) * scale;
  const labelFont = lab.font || 'Inter';
  const labelSize = (lab.size || 36) * scale;
  const accent = skill.palette?.accent || '#FFD400';

  const styles = [];
  const events = [];
  const counts = { captions: 0, bigWords: 0, labels: 0 };

  if (mode !== 'none') {
    const common = {
      font: captionFont,
      size: captionSize,
      secondary: cap.highlight || accent,
      outlineColor: cap.box || cap.outline || '#000000',
      outlineAlpha: cap.box ? 1 - clamp(cap.boxOpacity ?? 0.88, 0, 1) : 0,
      outlineWidth: cap.box ? 18 * scale : (cap.outlineWidth ?? 4) * scale,
      backColor: '#000000',
      backAlpha: cap.shadow ? 0.6 : 1,
      shadow: cap.shadow ?? 0,
      borderStyle: cap.box ? 3 : 1,
      alignment: 2,
    };
    if (mode === 'karaoke') {
      styles.push(styleLine({ name: 'Caption', ...common, primary: cap.highlight || accent, secondary: cap.color || '#FFFFFF' }));
    } else {
      styles.push(styleLine({ name: 'Caption', ...common, primary: cap.color || '#FFFFFF' }));
    }
    const fontFactor = /Anton|Bebas/i.test(captionFont) ? 0.5 : 0.56;
    const maxWords = cap.maxWords || (mode === 'phrase' ? 4 : 4);
    const lines = groupWords(words, mode, maxWords);

    lines.forEach((line, idx) => {
      const next = lines[idx + 1];
      const start = line[0].start;
      const lastEnd = line[line.length - 1].end;
      let end = next ? Math.min(lastEnd + 0.18, next[0].start - 0.02) : lastEnd + 0.25;
      end = clamp(end, start + 0.22, start + 6);
      if (end <= start) return;

      const uppercase = cap.uppercase !== false;
      const parts = line.map((w) => cleanWord(w.text, !uppercase)).filter(Boolean);
      if (!parts.length) return;
      const y = Math.round((CAPTION_Y[cap.position || 'low'] ?? 0.8) * height);
      const x = Math.round(width / 2);
      const size = fitFontSize(captionSize, parts, width, fontFactor);
      const fsOverride = size < Math.round(captionSize) - 1 ? `\\fs${size}` : '';

      let text;
      if (mode === 'karaoke') {
        let ks = '';
        line.forEach((w, i) => {
          const wordStart = w.start;
          const wordEnd = i < line.length - 1 ? Math.max(line[i + 1].start, wordStart + 0.03) : Math.max(end, wordStart + 0.03);
          const cs = Math.max(2, Math.round((wordEnd - wordStart) * 100));
          ks += `{\\k${cs}}${assEscapeText(parts[i] || '')}`;
          if (i < line.length - 1) ks += ' ';
        });
        text = `{\\an2\\pos(${x},${y})${fsOverride}\\fad(60,20)}${ks}`;
      } else if (mode === 'word') {
        text = `{\\an2\\pos(${x},${y})${fsOverride}\\fscx116\\fscy116\\t(0,110,\\fscx100\\fscy100)\\fad(30,0)}${assEscapeText(parts[0])}`;
      } else {
        text = `{\\an2\\move(${x},${y + Math.round(14 * scale)},${x},${y},0,110)${fsOverride}\\fad(70,40)}${assEscapeText(parts.join(' '))}`;
      }
      events.push(dialogue({ layer: 4, start, end, style: 'Caption', text }));
      counts.captions += 1;
    });
  }

  if (big.enabled && bigWords.length) {
    const pad = Math.round((big.plate ? (big.platePadding ?? 0.12) * bigSize : (big.outlineWidth ?? 6) * scale));
    styles.push(
      styleLine({
        name: 'BigWord',
        font: bigFont,
        size: bigSize,
        primary: big.color || '#FFFFFF',
        secondary: big.color || '#FFFFFF',
        outlineColor: big.plate || big.outline || '#000000',
        outlineAlpha: big.plate ? 1 - clamp(big.plateOpacity ?? 0.9, 0, 1) : 0,
        outlineWidth: pad,
        backColor: '#000000',
        backAlpha: 1,
        shadow: 0,
        borderStyle: big.plate ? 3 : 1,
        alignment: 5,
      }),
    );
    styles.push(
      styleLine({
        name: 'Accent',
        font: bigFont,
        size: 20,
        primary: big.accent || accent,
        secondary: big.accent || accent,
        outlineColor: big.accent || accent,
        outlineAlpha: 0,
        outlineWidth: 0,
        backColor: '#000000',
        backAlpha: 1,
        shadow: 0,
        borderStyle: 1,
        alignment: 5,
      }),
    );
    const fontFactor = /Archivo/i.test(bigFont) ? 0.74 : 0.52;
    for (const bw of bigWords) {
      const text = big.uppercase === false ? bw.text : bw.text.toUpperCase();
      const size = Math.max(Math.round(bigSize * 0.4), Math.min(Math.round(bigSize), Math.floor((0.84 * width) / (fontFactor * Math.max(1, text.length)))));
      const y = Math.round((BIGWORD_Y[big.position || 'upper'] ?? 0.28) * height);
      const x = Math.round(width / 2);
      const start = bw.start;
      const end = clamp(bw.end, start + 0.4, start + 3);
      const fs = size < Math.round(bigSize) - 1 ? `\\fs${size}` : '';
      events.push(
        dialogue({
          layer: 1,
          start,
          end,
          style: 'BigWord',
          text: `{\\an5\\pos(${x},${y})${fs}\\fscx82\\fscy82\\t(0,150,\\fscx100\\fscy100)\\fad(40,60)}${assEscapeText(text)}`,
        }),
      );
      const barW = Math.min(Math.round(width * 0.36), Math.round(text.length * size * 0.32));
      const barH = Math.max(6, Math.round(10 * scale));
      const barX = Math.round(x - barW / 2);
      const barY = Math.min(height - barH - 12, y + Math.round(size * 0.62));
      events.push(
        dialogue({
          layer: 1,
          start: start + 0.08,
          end,
          style: 'Accent',
          text: `{\\an7\\pos(${barX},${barY})\\p1\\fad(80,60)}m 0 0 l ${barW} 0 ${barW} ${barH} 0 ${barH}{\\p0}`,
        }),
      );
      counts.bigWords += 1;
    }
  }

  if (lab.enabled !== false && labels.length) {
    styles.push(
      styleLine({
        name: 'Label',
        font: labelFont,
        size: labelSize,
        primary: lab.color || '#0B0B0D',
        secondary: lab.color || '#0B0B0D',
        outlineColor: lab.box || accent,
        outlineAlpha: 1 - clamp(lab.boxOpacity ?? 0.95, 0, 1),
        outlineWidth: Math.round(12 * scale),
        backColor: '#000000',
        backAlpha: 1,
        shadow: 0,
        borderStyle: 3,
        alignment: 1,
      }),
    );
    const x = Math.round(64 * scale);
    const y = Math.round((LABEL_Y[lab.position || 'mid'] ?? 0.64) * height);
    for (const label of labels) {
      const text = String(label.text).trim().slice(0, 40);
      if (!text) continue;
      const size = fitFontSize(labelSize, [text], width * 0.72, 0.6);
      const fs = size < Math.round(labelSize) - 1 ? `\\fs${size}` : '';
      const start = label.start;
      const end = clamp(label.end, start + 0.6, start + 3.5);
      events.push(
        dialogue({
          layer: 3,
          start,
          end,
          style: 'Label',
          text: `{\\an1\\pos(${x},${y})${fs}\\move(-${Math.round(120 * scale)},${y},${x},${y},0,180)\\fad(120,80)}${assEscapeText(text)}`,
        }),
      );
      counts.labels += 1;
    }
  }

  const header = `[Script Info]
Title: ReelForge edit
ScriptType: v4.00+
PlayResX: ${width}
PlayResY: ${height}
WrapStyle: 2
ScaledBorderAndShadow: yes
YCbCr Matrix: TV.709

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
${styles.join('\n')}

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${events.join('\n')}
`;
  return { ass: header, counts };
}

export function normalizeTranscript(input, { duration, mode = 'word' }) {
  const toWord = (w) => {
    const text = String(w.word ?? w.text ?? '').trim();
    const start = Number(w.start ?? w.startTime ?? 0);
    const end = Number(w.end ?? w.endTime ?? start + 0.3);
    return { text, start: Math.max(0, start), end: Math.max(start + 0.04, end) };
  };

  if (!input) return { words: [], source: 'none' };
  if (typeof input === 'string') {
    const tokens = input.trim().split(/\s+/).filter(Boolean);
    if (!tokens.length) return { words: [], source: 'text' };
    const weight = tokens.reduce((s, t) => s + t.length + 2, 0);
    let cursor = 0;
    const words = tokens.map((t) => {
      const d = ((t.length + 2) / weight) * duration;
      const w = { text: t, start: round(cursor), end: round(cursor + Math.max(0.12, d * 0.85)) };
      cursor += d;
      return w;
    });
    return { words, source: 'text' };
  }
  if (Array.isArray(input)) {
    const words = input
      .map((item) => {
        if (item && typeof item === 'object' && Array.isArray(item.words)) return item.words.map(toWord);
        return [toWord(item)];
      })
      .flat()
      .filter((w) => w.text && isFinite(w.start));
    words.sort((a, b) => a.start - b.start);
    return { words, source: 'words' };
  }
  if (typeof input === 'object' && Array.isArray(input.words)) {
    const words = input.words.map(toWord).filter((w) => w.text).sort((a, b) => a.start - b.start);
    return { words, source: 'words' };
  }
  return { words: [], source: 'none' };
}
