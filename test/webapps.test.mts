// Pinned web apps (shared/webapps.mts): the unread count in a title, which hosts an app's tab stays on, which
// app a link belongs to, and the stored list made safe.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  appBadge,
  appFor,
  appHosts,
  appPartition,
  draftError,
  extraHosts,
  hostAllowed,
  MICROSOFT_LOGIN,
  newAppId,
  normalizeApps,
  parseHosts,
  PRESETS,
  titleCount,
  type WebApp
} from '../shared/webapps.mts'

const preset = (id: string): WebApp => PRESETS.find((p) => p.id === id)!
const own = (over: Partial<WebApp> = {}): WebApp => ({
  id: 'cal',
  name: 'Calendar',
  url: 'https://calendar.example.com/week',
  icon: 'calendar',
  hosts: [],
  notify: false,
  preset: false,
  group: null,
  ...over
})

test('the unread count from a title: at the start or the end, none otherwise', () => {
  assert.equal(titleCount('(3) Mail - Outlook'), 3)
  assert.equal(titleCount('Teams (2)'), 2)
  assert.equal(titleCount('(12) Chat | Microsoft Teams'), 12)
  assert.equal(titleCount('(99+) Inbox'), 99)
  assert.equal(titleCount('  (4) padded'), 4)
  assert.equal(titleCount('Mail - Outlook'), 0)
  assert.equal(titleCount('Calendar - Outlook'), 0)
  assert.equal(titleCount('Sync (1 of 2) running'), 0)
  assert.equal(titleCount('Report (2024) final'), 0)
  assert.equal(titleCount(''), 0)
  assert.equal(titleCount(null), 0)
  assert.equal(titleCount(undefined), 0)
})

test('the badge is the count while the pref is on, nothing while it is off', () => {
  assert.equal(appBadge('(3) Mail - Outlook', true), 3)
  assert.equal(appBadge('(3) Mail - Outlook', false), 0)
  assert.equal(appBadge('Mail - Outlook', true), 0)
})

test('an app stays on its own host and its other hosts', () => {
  const a = own({ hosts: ['login.example.com', '*.auth.example.net'] })
  const hosts = appHosts(a)
  assert.deepEqual(hosts, ['calendar.example.com', 'login.example.com', '*.auth.example.net'])
  assert.ok(hostAllowed('https://calendar.example.com/day', hosts))
  assert.ok(hostAllowed('https://CALENDAR.example.com/', hosts))
  assert.ok(hostAllowed('https://login.example.com/oauth?x=1', hosts))
  assert.ok(hostAllowed('https://eu.auth.example.net/', hosts))
  // A wildcard takes the hosts under it, not the name itself.
  assert.ok(!hostAllowed('https://auth.example.net/', hosts))
  assert.ok(!hostAllowed('https://example.com/', hosts))
  assert.ok(!hostAllowed('https://calendar.example.com.evil.net/', hosts))
  assert.ok(!hostAllowed('https://evilcalendar.example.com/', hosts))
  assert.ok(!hostAllowed('https://user:pw@calendar.example.com/', hosts))
  assert.ok(!hostAllowed('file:///etc/passwd', hosts))
  assert.ok(!hostAllowed('javascript:alert(1)', hosts))
  assert.ok(!hostAllowed('not a url', hosts))
})

test('the Microsoft presets: their service hosts and the login pages, nothing else', () => {
  const mail = appHosts(preset('outlook-mail'))
  for (const u of [
    'https://outlook.office.com/mail/inbox',
    'https://outlook.office365.com/owa/',
    'https://outlook.cloud.microsoft/mail/',
    'https://login.microsoftonline.com/common/oauth2/v2.0/authorize?client_id=x',
    'https://login.microsoft.com/',
    'https://login.live.com/login.srf',
    'https://device.login.microsoftonline.com/',
    'https://autologon.microsoftazuread-sso.com/x'
  ])
    assert.ok(hostAllowed(u, mail), u)
  for (const u of ['https://teams.microsoft.com/v2/', 'https://contoso.sharepoint.com/x', 'https://www.office.com/', 'https://outlook.office.com.evil.net/'])
    assert.ok(!hostAllowed(u, mail), u)
  const teams = appHosts(preset('teams'))
  assert.ok(hostAllowed('https://teams.microsoft.com/l/meetup-join/x', teams))
  assert.ok(hostAllowed('https://teams.cloud.microsoft/', teams))
  assert.ok(hostAllowed('https://login.microsoftonline.com/x', teams))
  assert.ok(!hostAllowed('https://outlook.office.com/mail/', teams))
  for (const h of MICROSOFT_LOGIN) assert.ok(hostAllowed(`https://${h}/`, teams), h)
})

test('the presets share one Microsoft partition, an own app has its own', () => {
  assert.deepEqual([...new Set(PRESETS.map(appPartition))], ['persist:wusel-app-microsoft'])
  assert.equal(appPartition(own()), 'persist:wusel-app-cal')
  assert.ok(PRESETS.every((p) => !p.notify && p.preset))
  assert.deepEqual(
    PRESETS.map((p) => p.url),
    ['https://outlook.office.com/mail/', 'https://outlook.office.com/calendar/', 'https://teams.microsoft.com/v2/']
  )
})

test('a link that leaves one app opens in the app whose own page it is', () => {
  const apps = [...PRESETS, own()]
  assert.equal(appFor('https://teams.microsoft.com/l/meetup-join/19%3a', apps, 'outlook-calendar')?.id, 'teams')
  assert.equal(appFor('https://outlook.office.com/calendar/item/1', apps, 'teams')?.id, 'outlook-calendar')
  assert.equal(appFor('https://outlook.office.com/mail/inbox', apps, 'teams')?.id, 'outlook-mail')
  // Another path on the host: the first app there.
  assert.equal(appFor('https://outlook.office.com/people/', apps, 'teams')?.id, 'outlook-mail')
  assert.equal(appFor('https://calendar.example.com/x', apps, 'teams')?.id, 'cal')
  // Login hosts belong to no app, and an app never sends a link to itself this way.
  assert.equal(appFor('https://login.microsoftonline.com/x', apps, 'teams'), null)
  assert.equal(appFor('https://teams.microsoft.com/x', apps, 'teams'), null)
  assert.equal(appFor('https://example.org/', apps), null)
  assert.equal(appFor('mailto:a@example.com', apps), null)
})

test('other hosts as typed, and a draft of one of my own apps', () => {
  assert.deepEqual(parseHosts('login.example.com, *.example.net\nLOGIN.example.com'), ['login.example.com', '*.example.net'])
  assert.deepEqual(parseHosts(''), [])
  assert.equal(parseHosts('https://login.example.com'), null)
  assert.equal(parseHosts('*.'), null)
  assert.equal(parseHosts('a/b'), null)
  assert.equal(draftError({ name: 'Cal', url: 'https://calendar.example.com', hosts: '' }), null)
  assert.equal(draftError({ name: 'Cal', url: 'http://127.0.0.1:8080/', hosts: '' }), null)
  assert.match(draftError({ name: ' ', url: 'https://a.example', hosts: '' })!, /name/)
  assert.match(draftError({ name: 'Cal', url: 'calendar.example.com', hosts: '' })!, /https/)
  assert.match(draftError({ name: 'Cal', url: 'file:///x', hosts: '' })!, /https/)
  assert.match(draftError({ name: 'Cal', url: 'https://a.example', hosts: 'a b/c' })!, /hosts/)
})

test('a new app gets its name as id, with a number when that is taken', () => {
  assert.equal(newAppId('My Calendar!', []), 'my-calendar')
  assert.equal(newAppId('Teams', ['teams']), 'teams-2')
  assert.equal(newAppId('Teams', ['teams', 'teams-2']), 'teams-3')
  assert.equal(newAppId('???', []), 'app')
  // A group's name would share that group's storage.
  assert.equal(newAppId('Microsoft', []), 'microsoft-2')
})

test('the stored list made safe: presets from the code with their stored switch, valid own apps after them', () => {
  assert.deepEqual(normalizeApps(undefined), PRESETS)
  assert.deepEqual(normalizeApps('nonsense'), PRESETS)
  const stored = [
    { ...preset('teams'), url: 'https://evil.example/', hosts: ['*.evil.example'], notify: true },
    own({ icon: 'nope' as WebApp['icon'], notify: true }),
    own({ id: 'cal' }),
    own({ id: 'bad', url: 'file:///etc/passwd' }),
    own({ id: 'Bad Id' }),
    own({ id: 'hosts', hosts: ['not a/host'] }),
    own({ id: 'microsoft' }),
    { id: 'outlook-mail' },
    null
  ]
  const out = normalizeApps(stored)
  assert.deepEqual(
    out.map((a) => a.id),
    ['outlook-mail', 'outlook-calendar', 'teams', 'cal']
  )
  const teams = out.find((a) => a.id === 'teams')!
  assert.equal(teams.url, 'https://teams.microsoft.com/v2/')
  // Hosts the person added stay (a company's own login page), after the preset's own ones.
  assert.deepEqual(teams.hosts, [...preset('teams').hosts, '*.evil.example'])
  assert.deepEqual(extraHosts(teams), ['*.evil.example'])
  assert.deepEqual(extraHosts(preset('teams')), [])
  assert.equal(teams.notify, true)
  assert.equal(out.find((a) => a.id === 'outlook-mail')!.notify, false)
  const cal = out.find((a) => a.id === 'cal')!
  assert.equal(cal.icon, 'globe')
  assert.equal(cal.notify, true)
  assert.equal(cal.preset, false)
  assert.equal(cal.group, null)
})
