// LARP's folders and socket per platform (shared/paths.mts). Pure: the platform is a parameter, so Linux checks Windows.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cacheDir, configDir, dataDir, defaultClaude, expandHome, gitPath, isPipe, socketPath, stateDir } from '../shared/paths.mts'

const WIN = { APPDATA: 'C:\\Users\\demo\\AppData\\Roaming', LOCALAPPDATA: 'C:\\Users\\demo\\AppData\\Local', USERNAME: 'demo' }

/** Joined with this system's separator, so the Linux cases read the same on a Windows runner. */
const fwd = (p: string): string => p.replaceAll('\\', '/')

test('Linux: XDG folders with their defaults, the socket in the runtime dir', () => {
  assert.deepEqual(
    [configDir({}, '/home/demo', 'linux'), stateDir({}, '/home/demo', 'linux'), dataDir({}, '/home/demo', 'linux'), cacheDir({}, '/home/demo', 'linux')].map(fwd),
    ['/home/demo/.config/larp', '/home/demo/.local/state/larp', '/home/demo/.local/share/larp', '/home/demo/.cache/larp']
  )
  assert.equal(fwd(socketPath({ XDG_RUNTIME_DIR: '/run/user/1000' }, '/home/demo', 'linux')), '/run/user/1000/larp.sock')
  assert.equal(fwd(defaultClaude('/home/demo', 'linux')), '/home/demo/.local/bin/claude')
})

test('Windows: config in %APPDATA%, the rest in %LOCALAPPDATA%, a named pipe per user', () => {
  assert.equal(stateDir(WIN, 'C:\\Users\\demo', 'win32'), 'C:\\Users\\demo\\AppData\\Local\\larp\\state')
  assert.equal(cacheDir(WIN, 'C:\\Users\\demo', 'win32'), 'C:\\Users\\demo\\AppData\\Local\\larp\\cache')
  assert.ok(configDir(WIN, 'C:\\Users\\demo', 'win32').startsWith(WIN.APPDATA))
  assert.ok(dataDir(WIN, 'C:\\Users\\demo', 'win32').startsWith(WIN.LOCALAPPDATA))
  assert.equal(socketPath(WIN, 'C:\\Users\\demo', 'win32'), '\\\\.\\pipe\\larp-demo')
  assert.ok(isPipe(socketPath(WIN, 'C:\\Users\\demo', 'win32')))
  assert.ok(!isPipe('/run/user/1000/larp.sock'))
  // The XDG variables still win, as the tests set them.
  assert.equal(stateDir({ ...WIN, XDG_STATE_HOME: 'D:\\t\\state' }, 'C:\\Users\\demo', 'win32').replaceAll('/', '\\'), 'D:\\t\\state\\larp')
  assert.equal(socketPath({ ...WIN, LARP_SOCKET: '\\\\.\\pipe\\x' }, 'C:\\Users\\demo', 'win32'), '\\\\.\\pipe\\x')
})

test('~ expansion: ~ and ~/ everywhere, ~\\ on Windows only', () => {
  assert.equal(expandHome('~/x', '/home/demo', 'linux'), '/home/demo/x')
  assert.equal(expandHome('~\\x', '/home/demo', 'linux'), '~\\x')
  assert.equal(expandHome('~other', '/home/demo', 'linux'), '~other')
  assert.equal(expandHome('~\\x', 'C:\\Users\\demo', 'win32'), 'C:\\Users\\demo\\x')
  assert.equal(expandHome('~', 'C:\\Users\\demo', 'win32'), 'C:\\Users\\demo')
  assert.equal(expandHome('~/acme/x', 'C:\\Users\\demo', 'win32'), 'C:\\Users\\demo\\acme\\x')
})

test("git's paths in Node's form: Git for Windows prints C:/x, Node builds C:\\x; Linux paths stay", () => {
  if (process.platform === 'win32') assert.equal(gitPath('C:/Users/demo/acme-api'), 'C:\\Users\\demo\\acme-api')
  else assert.equal(gitPath('/home/demo/acme-api'), '/home/demo/acme-api')
  assert.equal(gitPath(''), '')
})
