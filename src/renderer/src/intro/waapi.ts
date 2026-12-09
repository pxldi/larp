// Two helpers over the Web Animations API, shared by the blobs and the choreography.

/** Start an animation that keeps its last frame unless told otherwise. */
export const anim = (el: Element, frames: Keyframe[], o: KeyframeAnimationOptions): Animation =>
  el.animate(frames, { fill: 'forwards', ...o })

/** Resolves when the animation ends or is cancelled. */
export const ended = (a: Animation | undefined): Promise<void> =>
  a ? a.finished.then(() => undefined, () => undefined) : Promise.resolve()
