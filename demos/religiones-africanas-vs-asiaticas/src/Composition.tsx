import React from 'react';
import { AbsoluteFill, Sequence, useCurrentFrame } from 'remotion';
import { COLORS } from './designTokens';
import { SCENES } from './timeline';
import { EditorialChrome } from './components/EditorialChrome';
import { Scene01Hook3D } from './scenes/Scene01Hook3D';
import { Scene02ChapterMarquee } from './scenes/Scene02ChapterMarquee';
import { Scene03AfricanFocusList } from './scenes/Scene03AfricanFocusList';
import { Scene04AsianBezierFlow } from './scenes/Scene04AsianBezierFlow';
import { Scene05DualDialsCompare } from './scenes/Scene05DualDialsCompare';
import { Scene06ConvergenceNodes } from './scenes/Scene06ConvergenceNodes';
import { Scene07GhostThesis } from './scenes/Scene07GhostThesis';

export const MainComposition: React.FC = () => {
  const frame = useCurrentFrame();

  const currentScene =
    SCENES.find(
      (s) => frame >= s.startFrame && frame < s.startFrame + s.durationInFrames
    ) ?? SCENES[SCENES.length - 1];

  return (
    <AbsoluteFill style={{ backgroundColor: COLORS.bg }}>
      <Sequence from={SCENES[0].startFrame} durationInFrames={SCENES[0].durationInFrames}>
        <Scene01Hook3D durationInFrames={SCENES[0].durationInFrames} />
      </Sequence>

      <Sequence from={SCENES[1].startFrame} durationInFrames={SCENES[1].durationInFrames}>
        <Scene02ChapterMarquee durationInFrames={SCENES[1].durationInFrames} />
      </Sequence>

      <Sequence from={SCENES[2].startFrame} durationInFrames={SCENES[2].durationInFrames}>
        <Scene03AfricanFocusList durationInFrames={SCENES[2].durationInFrames} />
      </Sequence>

      <Sequence from={SCENES[3].startFrame} durationInFrames={SCENES[3].durationInFrames}>
        <Scene04AsianBezierFlow durationInFrames={SCENES[3].durationInFrames} />
      </Sequence>

      <Sequence from={SCENES[4].startFrame} durationInFrames={SCENES[4].durationInFrames}>
        <Scene05DualDialsCompare durationInFrames={SCENES[4].durationInFrames} />
      </Sequence>

      <Sequence from={SCENES[5].startFrame} durationInFrames={SCENES[5].durationInFrames}>
        <Scene06ConvergenceNodes durationInFrames={SCENES[5].durationInFrames} />
      </Sequence>

      <Sequence from={SCENES[6].startFrame} durationInFrames={SCENES[6].durationInFrames}>
        <Scene07GhostThesis durationInFrames={SCENES[6].durationInFrames} />
      </Sequence>

      <EditorialChrome
        topRightTag={currentScene.topRightTag}
        bottomLeftLabel={currentScene.bottomLeftLabel}
        inverted={currentScene.invertedChrome}
      />
    </AbsoluteFill>
  );
};
