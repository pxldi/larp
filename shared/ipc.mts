// WebSockets to the daemon over its unix socket or Windows named pipe. A `ws+unix://` URL cannot carry a pipe path
// (`\\.\pipe\…` is not a valid URL), so the URL names localhost and the connection goes to the socket instead.
import { connect } from 'node:net'
import WebSocket from 'ws'

export const daemonWs = (socket: string, path: string): WebSocket => new WebSocket(`ws://localhost${path}`, { createConnection: () => connect(socket) })
