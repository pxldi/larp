import yourTurn from '../assets/sounds/your-turn.ogg'

// One element, loaded once: a new Audio per ring would fetch and decode the file again every time.
let audio: HTMLAudioElement | null = null

/** The "your turn" chime (assets/sounds/SOURCES.md). A failed play is dropped: the desktop note still comes. */
export function playChime(): void {
  audio ??= Object.assign(new Audio(yourTurn), { volume: 0.55, preload: 'auto' })
  audio.currentTime = 0
  void audio.play().catch(() => {})
}
