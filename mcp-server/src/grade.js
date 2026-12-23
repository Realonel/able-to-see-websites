export const LOOKS = {
  none: null,
  clean: 'eq=contrast=1.04:saturation=1.06',
  'high-contrast': 'eq=contrast=1.16:brightness=-0.015:saturation=1.08,unsharp=5:5:0.5:5:5:0',
  cool: 'colorbalance=rs=-0.04:bs=0.07,eq=saturation=1.04:contrast=1.05',
  warm: 'colorbalance=rs=0.05:gs=0.02:bs=-0.05,eq=saturation=1.06:contrast=1.04',
  violet: 'colorbalance=rs=0.07:bs=0.13:gs=-0.02,eq=saturation=1.1:contrast=1.04',
  wine: 'colorbalance=rs=0.14:gs=-0.03,eq=contrast=1.08:saturation=1.12,vignette=PI/5',
  'warm-gold': 'colorbalance=rs=0.08:gs=0.05:bs=-0.06,eq=contrast=1.06:saturation=1.12',
  retro: 'eq=contrast=1.1:saturation=1.18,noise=alls=10:allf=t+u,vignette=PI/4.5',
  paper: 'eq=brightness=0.03:saturation=0.9:contrast=0.96,colorbalance=rs=0.02:gs=0.02:bs=-0.03',
};

export function gradeChain(look) {
  if (!look || look === 'none') return null;
  if (!(look in LOOKS)) {
    throw new Error(`Unknown look "${look}". Use one of: ${Object.keys(LOOKS).join(', ')}`);
  }
  return LOOKS[look];
}
