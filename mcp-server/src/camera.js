import { clamp } from './util.js';

export const CAMERA_TYPES = ['none', 'slow-zoom', 'zoom-out', 'punch', 'shake', 'handheld'];

export function cameraChain(camera, { width, height, fps = 30, duration = 1 } = {}) {
  const cfg = typeof camera === 'string' ? { type: camera } : camera || { type: 'none' };
  const type = cfg.type || 'none';
  const f = clamp(fps || 30, 1, 120);
  const frames = Math.max(1, Math.round(duration * f));
  const zoom = Number(cfg.zoom ?? 0.1);
  const cx = 'x=\'iw/2-(iw/zoom/2)\'';
  const cy = 'y=\'ih/2-(ih/zoom/2)\'';
  const head = `fps=${f}`;

  if (type === 'none') return `${head}`;
  if (type === 'slow-zoom') {
    const z = Math.min(1 + zoom, 1.6);
    return `${head},zoompan=z='min(1.0+${zoom}*on/${frames},${z})':${cx}:${cy}:d=1:s=${width}x${height}:fps=${f}`;
  }
  if (type === 'zoom-out') {
    const z = Math.min(1 + zoom, 1.6);
    return `${head},zoompan=z='1.0+${zoom}*(1-on/${frames})':${cx}:${cy}:d=1:s=${width}x${height}:fps=${f}`;
  }
  if (type === 'punch') {
    const period = Math.max(0.5, Number(cfg.period ?? 1.6)) * f;
    const amt = Number(cfg.amount ?? 0.065);
    return `${head},zoompan=z='1.0+${amt}*pow(sin(on/${period.toFixed(2)}*PI),2)':${cx}:${cy}:d=1:s=${width}x${height}:fps=${f}`;
  }
  if (type === 'shake' || type === 'handheld') {
    const minDim = Math.min(width, height);
    const m = Math.max(2, Math.round(minDim * (type === 'shake' ? 0.035 : 0.022)));
    const evenM = m % 2 ? m + 1 : m;
    const amp = type === 'shake' ? 0.3 : 0.16;
    const sx = `x='${evenM / 2}+${(evenM * amp).toFixed(2)}*sin(t*${type === 'shake' ? 37.3 : 1.7})+${(evenM * amp * 0.45).toFixed(2)}*sin(t*${type === 'shake' ? 61.7 : 3.9})'`;
    const sy = `y='${evenM / 2}+${(evenM * amp).toFixed(2)}*cos(t*${type === 'shake' ? 41.1 : 2.3})+${(evenM * amp * 0.4).toFixed(2)}*cos(t*${type === 'shake' ? 71.3 : 4.7})'`;
    return `${head},crop=w=iw-${evenM}:h=ih-${evenM}:${sx}:${sy},scale=${width}:${height}:flags=bicubic,setsar=1`;
  }
  throw new Error(`Unknown camera move "${type}". Use one of: ${CAMERA_TYPES.join(', ')}`);
}
