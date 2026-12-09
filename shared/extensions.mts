// Optional extensions beside the boards: a panel in the renderer with its own part in main. They live in
// src/extensions/<id>/ and are listed once per process (src/main/extensions.ts, src/renderer/src/extensions.tsx).
// Each talks to its main part over `ext:<id>:<channel>`; preload passes only those through.

/** Extension ids and channel names: lower case, digits and -. */
export const EXT_NAME = /^[a-z][a-z0-9-]*$/

export interface ExtApi {
  /** Ids of the extensions main started: those with a section in trackers.json, or all in demo mode. */
  list(): Promise<string[]>
  invoke<T = unknown>(id: string, channel: string, ...args: unknown[]): Promise<T>
  on<A extends unknown[]>(id: string, channel: string, cb: (...args: A) => void): () => void
}
