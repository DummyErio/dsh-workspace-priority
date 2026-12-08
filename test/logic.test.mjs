import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createContext, runInContext } from 'node:vm'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const bundlePath = fileURLToPath(new URL('../client.js', import.meta.url))

/**
 * Load the browser bundle in a minimal sandbox and hand back its test surface.
 * The factory only touches React at render time, so a stub is enough here.
 * @returns the bundle's module exports (including __test).
 */
function loadBundle() {
  const source = readFileSync(bundlePath, 'utf8')
  let factory
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(spec) {
          factory = spec.factory
        },
      },
    },
    console,
    setInterval,
    clearInterval,
    Date,
  }
  runInContext(source, createContext(sandbox))
  assert.equal(typeof factory, 'function', 'the bundle registers a lazy factory')

  const ReactStub = {
    createElement: () => null,
    useMemo: (factoryFn) => factoryFn(),
    useEffect: () => {},
    useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
    useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
  }
  return factory((id) => (id === 'react' ? ReactStub : {}))
}

const loaded = loadBundle()
const t = loaded.__test

/** Copy a value into this realm so structural assertions can compare it. */
const plain = (value) => JSON.parse(JSON.stringify(value))

const now = 1_800_000_000_000
const minutes = (value) => value * 60_000

/** One Session summary with the fields the sidebar reads. */
function session(id, fields = {}) {
  return {
    id,
    displayTitle: id,
    updatedAt: now - minutes(120),
    running: false,
    blank: false,
    ...fields,
  }
}

/** Wrap summaries into the shape collectWorkingMembers consumes. */
function list(summaries, extra = {}) {
  return {
    ids: summaries.map((entry) => entry.id),
    byId: Object.fromEntries(summaries.map((entry) => [entry.id, entry])),
    phase: 'ready',
    projectionsBySession: {},
    ...extra,
  }
}

/** Collect members with the common defaults. */
function members(sessions, overrides = {}) {
  return t.collectWorkingMembers({
    sessions,
    statuses: new Map(),
    archivedSessionIds: [],
    ranAt: new Map(),
    now,
    windowMinutes: 60,
    ...overrides,
  })
}

test('sortWorkspaceItems puts the newest conversation on top and empties last', () => {
  const items = [
    { workspaceId: 'a', sessionIds: ['s-a'] },
    { workspaceId: 'b', sessionIds: ['s-b'] },
    { workspaceId: 'c', sessionIds: [] },
    { workspaceId: 'd', sessionIds: ['s-d'] },
  ]
  const byId = {
    's-a': session('s-a', { updatedAt: now - minutes(90) }),
    's-b': session('s-b', { updatedAt: now - minutes(5) }),
    's-d': session('s-d', { updatedAt: now - minutes(30) }),
  }
  const ordered = t.sortWorkspaceItems(items, byId, new Set())
  assert.deepEqual([...ordered.map((entry) => entry.workspaceId)], ['b', 'd', 'a', 'c'])
})

test('sortWorkspaceItems keeps relative order for ties and skips noise rows', () => {
  const items = [
    { workspaceId: 'a', sessionIds: ['blank-a'] },
    { workspaceId: 'b', sessionIds: ['child-b'] },
    { workspaceId: 'c', sessionIds: ['archived-c'] },
    { workspaceId: 'd', sessionIds: ['far-d'] },
  ]
  const byId = {
    'blank-a': session('blank-a', { blank: true, updatedAt: now }),
    'child-b': session('child-b', { origin: 'subagent', updatedAt: now }),
    'archived-c': session('archived-c', { updatedAt: now }),
    'far-d': session('far-d', { updatedAt: now - minutes(10) }),
  }
  const ordered = t.sortWorkspaceItems(items, byId, new Set(['archived-c']))
  assert.deepEqual([...ordered.map((entry) => entry.workspaceId)], ['d', 'a', 'b', 'c'])
})

test('sortWorkspaceItems returns the same array when nothing moves', () => {
  const items = [
    { workspaceId: 'a', sessionIds: ['s-a'] },
    { workspaceId: 'b', sessionIds: ['s-b'] },
  ]
  const byId = {
    's-a': session('s-a', { updatedAt: now }),
    's-b': session('s-b', { updatedAt: now - minutes(10) }),
  }
  assert.equal(t.sortWorkspaceItems(items, byId, new Set()), items)
})

test('collectWorkingMembers keeps engaged sessions regardless of age and orders newest run first', () => {
  const sessions = list([
    session('running-long-ago', { running: true, updatedAt: now - minutes(240) }),
    session('waiting-long-ago', { updatedAt: now - minutes(240) }),
    session('unread-long-ago', { updatedAt: now - minutes(240) }),
    session('ran-recently', { updatedAt: now - minutes(240) }),
    session('idle-old', { updatedAt: now - minutes(240) }),
  ])
  const statuses = new Map([
    ['waiting-long-ago', { running: false, pendingInteraction: { kind: 'approval' }, completionUnread: false }],
    ['unread-long-ago', { running: false, pendingInteraction: undefined, completionUnread: true }],
  ])
  const ranAt = new Map([['ran-recently', now - minutes(10)]])

  const result = members(sessions, { statuses, ranAt })

  assert.deepEqual(
    [...result].sort(),
    ['ran-recently', 'running-long-ago', 'unread-long-ago', 'waiting-long-ago'],
  )
  /* Order is newest run first; the host re-projects it by its own Order by. */
  assert.equal(result[0], 'ran-recently')
  assert.equal(result.includes('idle-old'), false)
})

test('membership reads the last user prompt, so a reload keeps the window populated', () => {
  /* updatedAt is the last user prompt: fresh = prompted inside the window. */
  const sessions = list([session('prompted-20m', { updatedAt: now - minutes(20) })])
  assert.deepEqual([...members(sessions)], ['prompted-20m'])
})

test('a Session whose prompt is outside the window and that was never seen running stays out', () => {
  const sessions = list([session('long-done', { updatedAt: now - minutes(300) })])
  assert.deepEqual([...members(sessions)], [])
})

test('an observed run keeps a Session that its own prompt aged out of', () => {
  const sessions = list([session('long-run', { updatedAt: now - minutes(300) })])
  assert.deepEqual([...members(sessions, { ranAt: new Map([['long-run', now - minutes(2)]]) })], ['long-run'])
})

test('collectWorkingMembers honours the configured window on the observed run', () => {
  const inside = members(list([session('only')]), { ranAt: new Map([['only', now - minutes(60)]]) })
  const outside = members(list([session('only')]), { ranAt: new Map([['only', now - minutes(60) - 1000]]) })
  assert.deepEqual([...inside], ['only'])
  assert.deepEqual([...outside], [])
})

test('collectWorkingMembers drops blanks, subagent children and archived rows', () => {
  const sessions = list([
    session('blank', { blank: true }),
    session('child', { origin: 'subagent' }),
    session('archived'),
    session('keep'),
  ])
  const ranAt = new Map([
    ['blank', now],
    ['child', now],
    ['archived', now],
    ['keep', now],
  ])
  assert.deepEqual([...members(sessions, { archivedSessionIds: ['archived'], ranAt })], ['keep'])
})

test('the Session the main view shows is a member like any other', () => {
  const sessions = list([session('open'), session('other')])
  const ranAt = new Map([['open', now], ['other', now - minutes(5)]])
  assert.deepEqual([...members(sessions, { ranAt })].sort(), ['open', 'other'])
})

test('collectWorkingMembers includes a parent whose subagent child is still running', () => {
  const parent = session('parent', { updatedAt: now - minutes(300) })
  const sessions = list([parent, session('child', { origin: 'subagent', updatedAt: now - minutes(300) })], {
    projectionsBySession: {
      parent: { values: { subagentCatalog: [{ id: 'child' }] } },
    },
  })
  const statuses = new Map([['child', { running: true, pendingInteraction: undefined, completionUnread: false }]])
  assert.deepEqual([...members(sessions, { statuses })], ['parent'])
})

test('collectWorkingMembers survives an empty or partial snapshot', () => {
  assert.deepEqual(plain(t.collectWorkingMembers({ now, windowMinutes: 60 })), [])
})

test('buildWorkingWorkspace produces a Workspace-shaped group with a real creation instant', () => {
  const workspace = t.buildWorkingWorkspace(['s1', 's2'], 'Working set · 2', now)
  assert.equal(workspace.workspaceId, t.WORKING_ID)
  assert.equal(workspace.title, 'Working set · 2')
  assert.deepEqual([...workspace.sessionIds], ['s1', 's2'])
  assert.equal(workspace.path, undefined)
  assert.equal(workspace.createdAt, new Date(now).toISOString())
  assert.equal(workspace.updatedAt, new Date(now).toISOString())
  /* A missing instant still yields a parseable date instead of the epoch. */
  const fallback = t.buildWorkingWorkspace([], 'x', undefined)
  assert.equal(Number.isNaN(Date.parse(fallback.createdAt)), false)
  assert.equal(Date.parse(fallback.createdAt) > 0, true)
})

test('normalizeSettings clamps the window and defaults missing fields to on', () => {
  assert.deepEqual(plain(t.normalizeSettings(null)), plain(t.DEFAULT_SETTINGS))
  assert.deepEqual(plain(t.normalizeSettings({ sortWorkspaces: false, workingGroup: false, windowMinutes: 30 })), {
    sortWorkspaces: false,
    workingGroup: false,
    windowMinutes: 30,
  })
  assert.equal(t.normalizeSettings({ windowMinutes: 1 }).windowMinutes, 5)
  assert.equal(t.normalizeSettings({ windowMinutes: 99999 }).windowMinutes, 1440)
  assert.equal(t.normalizeSettings({ windowMinutes: '45' }).windowMinutes, 45)
  assert.equal(t.normalizeSettings({ windowMinutes: 'nope' }).windowMinutes, 60)
  assert.equal(t.normalizeSettings({ windowMinutes: 0 }).windowMinutes, 60)
})

test('parseWindowMinutes leaves in-progress typing alone and clamps on commit', () => {
  assert.equal(t.parseWindowMinutes(''), undefined)
  assert.equal(t.parseWindowMinutes('  '), undefined)
  assert.equal(t.parseWindowMinutes('12'), 12)
  assert.equal(t.parseWindowMinutes('1'), 5)
  assert.equal(t.parseWindowMinutes('5000'), 1440)
  assert.equal(t.parseWindowMinutes('60.4'), 60)
  assert.equal(t.parseWindowMinutes('abc'), undefined)
  assert.equal(t.parseWindowMinutes('-3'), undefined)
})

test('isWorkspaceBrowser recognizes the shipped component and refuses its own wrapper', () => {
  function WorkspaceBrowser() {}
  assert.equal(t.isWorkspaceBrowser(WorkspaceBrowser), true)
  function wrapped() {}
  wrapped.__dshWorkbenchSidebar = true
  assert.equal(t.isWorkspaceBrowser(wrapped), false)
  assert.equal(t.isWorkspaceBrowser(undefined), false)
  assert.equal(t.isWorkspaceBrowser(() => null), false)
})

test('the bundle exports the client plugin face', () => {
  assert.equal(typeof loaded.apply, 'function')
  assert.deepEqual([...loaded.inject], ['slots', 'locale'])
})


test('readRanAt round-trips through serializeRanAt and drops junk', () => {
  const map = new Map([['a', now - minutes(5)], ['b', now - minutes(30)]])
  const restored = t.readRanAt(t.serializeRanAt(map), now)
  assert.deepEqual(plain([...restored.entries()]), [['a', now - minutes(5)], ['b', now - minutes(30)]])

  assert.equal(t.readRanAt('not json', now).size, 0)
  assert.equal(t.readRanAt(JSON.stringify({ v: 1, at: { x: 'nope', y: -1 } }), now).size, 0)
  assert.deepEqual([...t.readRanAt(JSON.stringify({ v: 1, at: { ok: now } }), now).keys()], ['ok'])
})

test('readRanAt prunes observations older than the largest configurable window', () => {
  const stale = now - minutes(1441)
  const map = new Map([['stale', stale], ['fresh', now - minutes(10)]])
  assert.deepEqual([...t.readRanAt(t.serializeRanAt(map), now).keys()], ['fresh'])
})

test('noteRunning stamps running Sessions and keeps the last run of finished ones', () => {
  const sessions = list([
    session('running', { running: true }),
    session('idle'),
  ])
  const map = new Map()
  const changed = t.noteRunning(map, sessions, new Map(), now)
  assert.equal(changed, true)
  assert.deepEqual([...map.keys()], ['running'])
  assert.equal(map.get('running'), now)

  /* Not running any more: the stamp stays, because the window reads it. */
  const idleAgain = list([session('running', { running: false })])
  t.noteRunning(map, idleAgain, new Map(), now + minutes(1))
  assert.equal(map.get('running'), now)
})

test('noteRunning throttles its rewrites to once a minute', () => {
  const map = new Map()
  const sessions = list([session('running', { running: true })])
  t.noteRunning(map, sessions, new Map(), now)
  const advanced = t.noteRunning(map, sessions, new Map(), now + 30_000)
  assert.equal(advanced, false, 'a half-minute later nothing is rewritten')
  assert.equal(map.get('running'), now)
  const later = t.noteRunning(map, sessions, new Map(), now + 61_000)
  assert.equal(later, true)
  assert.equal(map.get('running'), now + 61_000)
})
