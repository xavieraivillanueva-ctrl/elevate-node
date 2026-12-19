import React from 'react';
import { Composition } from 'remotion';
import { MainComposition } from './Composition';
import { FPS, HEIGHT, TOTAL_FRAMES, WIDTH } from './timeline';

export const RemotionRoot: React.FC = () => {
  return (
    <Composition
      id="ReligionesComparadas"
      component={MainComposition}
      durationInFrames={TOTAL_FRAMES}
      fps={FPS}
      width={WIDTH}
      height={HEIGHT}
    />
  );
};
