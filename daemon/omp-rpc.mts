import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createInterface } from 'node:readline'

export type RpcFrame = { type: string } & Record<string, unknown>
type Pending = { finish: (error: Error | null, data?: unknown) => void; command: string }
type Exit = { exitCode: number }

const TIMEOUT = 30_000
const MAX_INPUT_BYTES = 15 * 1024 * 1024
const MAX_FRAME_BYTES = 64 * 1024 * 1024
const UTF8 = new TextDecoder('utf-8', { fatal: true })
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/

type Chunks = { id: string; count: number; index: number; offset: number; bytes: Buffer }

export const object = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null

export const string = (value: unknown): string => typeof value === 'string' ? value : ''

export class OmpRpc {
  private child: ChildProcessWithoutNullStreams
  private pending = new Map<string, Pending>()
  private sequence = 0
  private chunks: Chunks | null = null
  private frameLimit = MAX_FRAME_BYTES
  private stopping = false
  private stopTimer?: ReturnType<typeof setTimeout>
  private killTimer?: ReturnType<typeof setTimeout>
  readonly ready: Promise<void>

  constructor(
    command: string, args: string[], cwd: string, env: Record<string, string>,
    onFrame: (frame: RpcFrame) => void, show: (text: string) => void, onExit: (event: Exit) => void
  ) {
    this.child = spawn(command, args, { cwd, env, windowsHide: true })
    let start: (frame: Record<string, unknown>) => void
    let fail: (error: Error) => void
    const timeout = setTimeout(() => fail(new Error('OMP did not become ready.')), TIMEOUT)
    timeout.unref()
    const wireReady = new Promise<Record<string, unknown>>((resolve, reject) => {
      start = (frame) => { clearTimeout(timeout); resolve(frame) }
      fail = (error) => { clearTimeout(timeout); reject(error) }
    })
    this.ready = wireReady.then(async (frame) => {
      const limit = frame.maxReassembledFrameBytes
      if (typeof limit === 'number' && Number.isSafeInteger(limit) && limit > 0) this.frameLimit = Math.min(limit, MAX_FRAME_BYTES)
      if (Array.isArray(frame.supportedProtocolVersions) && frame.supportedProtocolVersions.includes(2))
        await this.request({ type: 'negotiate_protocol', protocolVersion: 2 }, TIMEOUT)
    })
    this.child.stdin.on('error', () => this.close())
    const lines = createInterface({ input: this.child.stdout, crlfDelay: Infinity })
    let failure: Error | null = null
    this.child.on('error', (error) => {
      failure = error
      fail(error)
    })
    this.child.stderr.setEncoding('utf8').on('data', show)
    this.child.once('close', (code) => {
      this.stopping = true
      clearTimeout(this.stopTimer)
      clearTimeout(this.killTimer)
      if (this.chunks && !failure) {
        this.chunks = null
        failure = new Error('OMP stopped during a chunked RPC frame.')
        show(`${failure.message}\n`)
      }
      const error = failure ?? new Error('OMP has stopped.')
      fail(error)
      for (const request of this.pending.values()) request.finish(error)
      onExit({ exitCode: failure ? 1 : code ?? 1 })
    })
    lines.on('line', (line) => {
      try {
        const frame = this.decode(line)
        if (!frame) return
        if (frame.type === 'ready') start(frame)
        else if (frame.type === 'response') {
          const request = this.pending.get(string(frame.id))
          if (request && request.command === frame.command) {
            const error = frame.success === true ? null : new Error(string(frame.error) || `OMP command failed: ${request.command}`)
            request.finish(error, frame.data)
          }
        } else onFrame(frame)
      } catch (error) {
        this.chunks = null
        failure = error instanceof Error ? error : new Error(String(error))
        show(`OMP: ${failure.message}\n`)
        this.close()
      }
    })
  }

  private decode(line: string): RpcFrame | null {
    let frame: Record<string, unknown> | null
    try {
      frame = object(JSON.parse(line))
    } catch {
      frame = null
    }
    if (frame?.type !== 'rpc_chunk') {
      if (this.chunks) throw new Error('OMP interrupted a chunked RPC frame.')
      return frame && typeof frame.type === 'string' ? frame as RpcFrame : null
    }

    const { chunkId, index, count, byteLength, data } = frame
    if (typeof chunkId !== 'string' || !chunkId ||
        typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0 ||
        typeof count !== 'number' || !Number.isSafeInteger(count) || count <= index ||
        typeof byteLength !== 'number' || !Number.isSafeInteger(byteLength) || byteLength < count || byteLength > this.frameLimit ||
        typeof data !== 'string' || data.length > Math.ceil(byteLength / 3) * 4 || data.length % 4 !== 0 || !BASE64.test(data))
      throw new Error('OMP sent an invalid RPC chunk.')

    const chunks = this.chunks ?? (index === 0 ? { id: chunkId, count, index: 0, offset: 0, bytes: Buffer.alloc(byteLength) } : null)
    if (!chunks || chunks.id !== chunkId || chunks.count !== count || chunks.index !== index || chunks.bytes.length !== byteLength)
      throw new Error('OMP sent RPC chunks out of sequence.')

    const part = Buffer.from(data, 'base64')
    if (!part.length || chunks.offset + part.length > byteLength) throw new Error('OMP sent an invalid RPC chunk size.')
    chunks.offset += part.copy(chunks.bytes, chunks.offset)
    chunks.index++
    if (chunks.index < count) {
      this.chunks = chunks
      return null
    }

    this.chunks = null
    if (chunks.offset !== byteLength) throw new Error('OMP sent an incomplete chunked RPC frame.')
    const decoded = object(JSON.parse(UTF8.decode(chunks.bytes)))
    if (!decoded || typeof decoded.type !== 'string' || decoded.type === 'rpc_chunk') throw new Error('OMP sent an invalid chunked RPC frame.')
    return decoded as RpcFrame
  }

  send(frame: RpcFrame): boolean {
    if (this.stopping || this.child.stdin.destroyed) return false
    const data = JSON.stringify(frame) + '\n'
    if (Buffer.byteLength(data) > MAX_INPUT_BYTES) throw new Error('OMP message exceeds 15 MiB.')
    this.child.stdin.write(data)
    return true
  }

  async ask(frame: RpcFrame, timeoutMs = TIMEOUT): Promise<unknown> {
    await this.ready
    return this.request(frame, timeoutMs)
  }

  private request(frame: RpcFrame, timeoutMs: number): Promise<unknown> {
    const id = `larp-${++this.sequence}`
    return new Promise((resolve, reject) => {
      const finish = (error: Error | null, data?: unknown): void => {
        clearTimeout(timeout)
        this.pending.delete(id)
        if (error) reject(error)
        else resolve(data)
      }
      const timeout = setTimeout(() => finish(new Error(`OMP did not answer ${frame.type}.`)), timeoutMs)
      timeout.unref()
      this.pending.set(id, { finish, command: frame.type })
      try {
        if (!this.send({ ...frame, id })) finish(new Error('OMP has stopped.'))
      } catch (error) {
        finish(error instanceof Error ? error : new Error(String(error)))
      }
    })
  }

  close(): void {
    if (this.stopping) return
    this.stopping = true
    this.child.stdin.end()
    this.stopTimer = setTimeout(() => this.child.kill('SIGTERM'), 2000)
    this.killTimer = setTimeout(() => this.child.kill('SIGKILL'), 5000)
    this.stopTimer.unref()
    this.killTimer.unref()
  }
}
