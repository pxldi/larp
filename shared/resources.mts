export interface ResourceMemory {
  used: number
  total: number
}

export interface Resources {
  /** Percent busy across the machine's processors and NVIDIA GPUs, respectively. */
  cpu: number | null
  gpu: number | null
  /** Machine RAM and NVIDIA VRAM, in bytes. */
  ram: ResourceMemory | null
  vram: ResourceMemory | null
}
