// src/scene/pointSprite.ts
//
// A point of light drawn as a Gaussian sprite (the small bodies' and the
// satellites'; the stars' is stars.ts setStarScale): the same width in CSS
// pixels whatever the render scale, never under 0.8 render pixels, with
// the peak scaled to keep the light a point gives when the width is held.
// deviceRatio: the screen's pixel ratio; renderRatio: the canvas's.
// sigma (render px), the sprite's size (px) and the peak's scale, for the
// shaders' uSigma, uSize and uPeakScale.

export function gaussianPoint(deviceRatio: number, renderRatio: number): { sigma: number; size: number; peakScale: number } {
  const want = (0.55 + 0.35 * deviceRatio) * (renderRatio / deviceRatio), sigma = Math.max(0.8, want);
  return { sigma, size: Math.ceil(7 * sigma) + 1, peakScale: (want / sigma) ** 2 };
}
