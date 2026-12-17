import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { cpus, freemem, totalmem } from 'node:os'
import type { ResourceMemory, Resources } from '../../shared/resources.mts'

const SAMPLE_MS = 2000
const MIB = 1024 ** 2

interface CpuTimes {
  idle: number
  total: number
}

interface Sources {
  now(): number
  cpu(): Promise<CpuTimes | null>
  ram(): Promise<ResourceMemory | null>
  nvidia(): Promise<string>
}

export function parseCpuTimes(text: string): CpuTimes | null {
  const values = text.match(/^cpu[ \t]+([^\r\n]+)/m)?.[1].trim().split(/\s+/).slice(0, 8).map(Number)
  if (!values || values.length < 4 || values.some((n) => !Number.isFinite(n) || n < 0)) return null
  // Linux includes guest time in user and nice. Only the first eight columns count.
  return { idle: values[3] + (values[4] ?? 0), total: values.reduce((a, b) => a + b, 0) }
}

export function parseRam(text: string): ResourceMemory | null {
  const total = Number(text.match(/^MemTotal:[ \t]+(\d+)[ \t]+kB\b/m)?.[1]) * 1024
  const available = Number(text.match(/^MemAvailable:[ \t]+(\d+)[ \t]+kB\b/m)?.[1]) * 1024
  if (!(total > 0) || !(available >= 0 && available <= total)) return null
  return { used: total - available, total }
}

export function parseNvidia(text: string): Pick<Resources, 'gpu' | 'vram'> {
  const rows = text.split('\n').filter((line) => line.trim()).map((line) =>
    line.split(',').map((field) => field.trim() ? Number(field) : NaN)
  )
  if (!rows.length) return { gpu: null, vram: null }
  const gpu = rows.every(([load]) => load >= 0 && load <= 100)
    ? rows.reduce((sum, [load]) => sum + load, 0) / rows.length
    : null
  const vram = rows.every(([, used, total]) => total > 0 && Number.isFinite(total) && used >= 0 && used <= total)
    ? rows.reduce((sum, [, used, total]) => ({ used: sum.used + used * MIB, total: sum.total + total * MIB }), { used: 0, total: 0 })
    : null
  return { gpu, vram }
}

async function cpuTimes(): Promise<CpuTimes | null> {
  if (process.platform === 'linux') return parseCpuTimes(await readFile('/proc/stat', 'utf8'))
  return cpus().reduce(
    (result, { times: { user, nice, sys, idle, irq } }) => ({ idle: result.idle + idle, total: result.total + user + nice + sys + idle + irq }),
    { idle: 0, total: 0 }
  )
}

async function ram(): Promise<ResourceMemory | null> {
  if (process.platform === 'linux') return parseRam(await readFile('/proc/meminfo', 'utf8'))
  const total = totalmem()
  return total > 0 ? { used: total - freemem(), total } : null
}

function nvidia(): Promise<string> {
  return new Promise((resolve) => {
    execFile('nvidia-smi', ['--query-gpu=utilization.gpu,memory.used,memory.total', '--format=csv,noheader,nounits'], {
      timeout: 1250,
      maxBuffer: 64 * 1024,
      windowsHide: true
    }, (error, stdout) => resolve(error ? '' : stdout))
  })
}

function cpuLoad(previous: CpuTimes | null, current: CpuTimes | null): number | null {
  if (!previous || !current) return null
  const total = current.total - previous.total
  const idle = current.idle - previous.idle
  return total > 0 && idle >= 0 && idle <= total ? (1 - idle / total) * 100 : null
}

export function createResourceReader(sources: Sources): () => Promise<Resources> {
  let sampledAt = -Infinity
  let previous: CpuTimes | null = null
  let pending: Promise<Resources> | null = null
  let snapshot: Resources | null = null
  return () => {
    if (pending) return pending
    if (snapshot && sources.now() - sampledAt < SAMPLE_MS) return Promise.resolve(snapshot)
    sampledAt = sources.now()
    const sample = async (): Promise<Resources> => {
      const [current, memory, graphics] = await Promise.all([
        sources.cpu().catch(() => null),
        sources.ram().catch(() => null),
        sources.nvidia().catch(() => '')
      ])
      const cpu = cpuLoad(previous, current)
      previous = current
      snapshot = { cpu, ram: memory, ...parseNvidia(graphics) }
      return snapshot
    }
    pending = sample().finally(() => { pending = null })
    return pending
  }
}

export const readResources = createResourceReader({ now: () => performance.now(), cpu: cpuTimes, ram, nvidia })
