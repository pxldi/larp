import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createResourceReader, parseCpuTimes, parseNvidia, parseRam } from '../src/main/resources.mts'

test('Linux CPU uses aggregate counters and treats I/O wait as idle', () => {
  const stat = 'cpu  10 2 4 100 8 2 3 1 4 2\ncpu0 6 1 2 60 4 1 2 1'
  assert.deepEqual(parseCpuTimes(stat), { idle: 108, total: 130 })
  assert.equal(parseCpuTimes('cpu0 6 1 2 60'), null)
  assert.equal(parseCpuTimes('cpu 10 2 nope 100'), null)
})

test('Linux RAM counts available page cache as available memory', () => {
  const meminfo = 'MemTotal:  1048576 kB\nMemFree:     1000 kB\nMemAvailable: 524288 kB\n'
  assert.deepEqual(parseRam(meminfo), { used: 512 * 1024 ** 2, total: 1024 ** 3 })
  assert.equal(parseRam('MemTotal: 100 kB\nMemAvailable: 120 kB'), null)
  assert.equal(parseRam('MemTotal: 100 kB\nMemFree: 20 kB'), null)
})

test('NVIDIA readings average device load and sum memory in bytes', () => {
  const mib = 1024 ** 2
  assert.deepEqual(parseNvidia('20, 200, 4096\n80, 600, 8192\n'), { gpu: 50, vram: { used: 800 * mib, total: 12288 * mib } })
  assert.deepEqual(parseNvidia('[N/A], 42, 100'), { gpu: null, vram: { used: 42 * mib, total: 100 * mib } })
  assert.deepEqual(parseNvidia('12, [Not Supported], [Not Supported]'), { gpu: 12, vram: null })
  assert.deepEqual(parseNvidia(''), { gpu: null, vram: null })
})

test('the reader shares a pending sample and throttles a failed GPU read', async () => {
  let at = 0
  let frames = 0
  let fail = true
  const read = createResourceReader({
    now: () => at,
    cpu: async () => {
      frames++
      return { idle: frames * 25, total: frames * 100 }
    },
    ram: async () => ({ used: 25, total: 100 }),
    nvidia: async () => {
      if (fail) throw new Error('device missing')
      return '42, 2, 8'
    }
  })
  const first = read()
  assert.equal(read(), first)
  assert.deepEqual(await first, { cpu: null, gpu: null, ram: { used: 25, total: 100 }, vram: null })
  fail = false
  at = 1999
  assert.equal((await read()).gpu, null)
  assert.equal(frames, 1)
  at = 2000
  assert.deepEqual(await read(), { cpu: 75, gpu: 42, ram: { used: 25, total: 100 }, vram: { used: 2 * 1024 ** 2, total: 8 * 1024 ** 2 } })
  assert.equal(frames, 2)
})
