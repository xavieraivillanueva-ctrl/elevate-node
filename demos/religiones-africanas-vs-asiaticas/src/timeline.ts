export const FPS = 30;
export const WIDTH = 1920;
export const HEIGHT = 1080;

export interface SceneTiming {
  id: string;
  startFrame: number;
  durationInFrames: number;
  voiceDelaySec: number;
  voiceDurationSec: number;
  topRightTag: string;
  bottomLeftLabel: string;
  invertedChrome?: boolean;
}

export const SCENES: SceneTiming[] = [
  {
    id: 'scene_01',
    startFrame: 0,
    durationInFrames: 404,
    voiceDelaySec: 0.25,
    voiceDurationSec: 12.6,
    topRightTag: 'INTRO · DOS COSMOVISIONES',
    bottomLeftLabel: '00 / 04 · PLANTEAMIENTO',
  },
  {
    id: 'scene_02',
    startFrame: 404,
    durationInFrames: 129,
    voiceDelaySec: 0.22,
    voiceDurationSec: 3.62,
    topRightTag: 'CAPÍTULO 01',
    bottomLeftLabel: '01 / 04 · ORIGEN',
    invertedChrome: true,
  },
  {
    id: 'scene_03',
    startFrame: 533,
    durationInFrames: 465,
    voiceDelaySec: 0.25,
    voiceDurationSec: 14.64,
    topRightTag: 'ÁFRICA · TRADICIONES VIVAS',
    bottomLeftLabel: '01 / 04 · TRADICIONES AFRICANAS',
  },
  {
    id: 'scene_04',
    startFrame: 998,
    durationInFrames: 437,
    voiceDelaySec: 0.25,
    voiceDurationSec: 13.7,
    topRightTag: 'ASIA · ORDEN CÓSMICO',
    bottomLeftLabel: '02 / 04 · TRADICIONES ASIÁTICAS',
  },
  {
    id: 'scene_05',
    startFrame: 1435,
    durationInFrames: 359,
    voiceDelaySec: 0.25,
    voiceDurationSec: 11.11,
    topRightTag: 'CONTRASTE · ORAL VS ESCRITO',
    bottomLeftLabel: '03 / 04 · DOS EJES DISTINTOS',
  },
  {
    id: 'scene_06',
    startFrame: 1794,
    durationInFrames: 356,
    voiceDelaySec: 0.25,
    voiceDurationSec: 10.99,
    topRightTag: 'CONVERGENCIA · 3 PILARES',
    bottomLeftLabel: '04 / 04 · VERDADES EN COMÚN',
  },
  {
    id: 'scene_07',
    startFrame: 2150,
    durationInFrames: 309,
    voiceDelaySec: 0.25,
    voiceDurationSec: 9.43,
    topRightTag: 'CIERRE · LA IDEA CENTRAL',
    bottomLeftLabel: 'CONCLUSIÓN · SÍNTESIS',
  },
];

export const TOTAL_FRAMES = SCENES.reduce((acc, s) => acc + s.durationInFrames, 0);
