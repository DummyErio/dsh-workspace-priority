import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createContext, runInContext } from 'node:vm'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const bundlePath = fileURLToPath(new URL('../client.js', import.meta.url))

/**
 * Load the bundle with a React stub that records what the wrapper passes to the
 * shipped component, so the projection can be asserted without a DOM.
 * @returns the bundle's module exports plus the recorded render props.
 */
function loadBundle(options = {}) {
  const source = readFileSync(bundlePath, 'utf8')
  let factory
  runInContext(
    source,
    createContext({
      window: {
        __ModuleLoader__: { load: (spec) => { factory = spec.factory } },
        addEventListener: () => {},
        removeEventListener: () => {},
      },
      localStorage: options.localStorage,
      console,
      setInterval: () => 0,
      clearInterval: () => {},
      Date,
    }),
  )
  const rendered = { props: undefined, elements: 0, texts: [] }
  const ReactStub = {
    createElement: (type, props, ...children) => {
      rendered.elements += 1
      /* Render nested function components like React would, so row copy is observed. */
      if (typeof type === 'function') return type(props ?? {})
      for (const child of children.flat(Infinity)) {
        if (typeof child === 'string') rendered.texts.push(child)
      }
      return null
    },
    useMemo: (factoryFn) => factoryFn(),
    useEffect: () => {},
    useRef: (init) => ({ current: init }),
    useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
    useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
  }
  return { exports: factory((id) => (id === 'react' ? ReactStub : {})), rendered }
}

const { exports: loaded, rendered } = loadBundle()

/** Copy a value into this realm so structural assertions can compare it. */
const plain = (value) => JSON.parse(JSON.stringify(value))

/* Anchor fixtures to the render clock: the window is evaluated against Date.now(). */
const now = Date.now()
const minutes = (value) => value * 60_000

/** The shipped browser registration the wrapper expects (matched by name). */
function WorkspaceBrowser(props) {
  rendered.props = props
  return null
}
const shippedBrowser = WorkspaceBrowser

/** A settings/sidebar client context just wide enough for apply(). */
function fakeContext(entry) {
  const registrations = []
  const injected = {}
  const ctx = {
    effect(fn) {
      fn()
      return () => {}
    },
    get(name) {
      if (name !== 'locale') return undefined
      return {
        register: () => () => {},
        bind: () => (key) =>
          ({
            'settings.nav': '工作区排序',
            'settings.tab': '工作区排序',
            'settings.title': '工作区排序',
            'settings.window.title': '时间窗（分钟）',
            'settings.workingGroup.title': '显示「活动会话」分组',
            'group.title': '活动会话 · {count}',
          })[key] ?? key,
      }
    },
    slots: {
      entries: (name) => (name === 'sidebar.workspaces' ? [entry] : []),
      subscribe: () => () => {},
      inject(name, factoryFn) {
        injected[name] = factoryFn
      },
      register(options, component) {
        registrations.push({ options, component })
        return () => {}
      },
    },
  }
  ctx.__registrations = registrations
  /* Injectors run when the shell declares each slot, i.e. after apply(). */
  ctx.__injectSettings = () => {
    injected['settings.section']?.()
    injected['settings.plugins.tab']?.()
  }
  return ctx
}

/** One session summary with the fields the sidebar reads. */
function session(id, fields = {}) {
  return { id, displayTitle: id, updatedAt: now - minutes(5), running: false, blank: false, ...fields }
}

test('apply() registers the settings page in both settings entry points', () => {
  const entry = { component: shippedBrowser }
  const ctx = fakeContext(entry)

  loaded.apply(ctx)
  ctx.__injectSettings()

  assert.equal(ctx.__registrations.length, 2, 'one Settings nav row and one Plugins-page tab')
  const navRow = ctx.__registrations.find((entry) => entry.options.name === 'settings.section')
  const pluginsTab = ctx.__registrations.find((entry) => entry.options.name === 'settings.plugins.tab')

  assert.equal(navRow.options.id, 'workspace-priority')
  assert.equal(navRow.options.order, 40)
  assert.equal(navRow.options.locale, 'workspace-priority')
  /* The nav label the shell renders beside the section title. */
  assert.equal(navRow.options.label(), '工作区排序')
  assert.equal(typeof navRow.component, 'function', 'the section renders a component')

  assert.equal(pluginsTab.options.id, 'workspace-priority')
  assert.equal(pluginsTab.options.order, 60)
  assert.equal(pluginsTab.options.label(), '工作区排序')
  assert.equal(pluginsTab.component, navRow.component, 'both entry points render the same page')
})

test('the settings page renders localized copy even without a t seat', () => {
  const entry = { component: WorkspaceBrowser }
  const ctx = fakeContext(entry)
  loaded.apply(ctx)
  ctx.__injectSettings()

  const tab = ctx.__registrations.find((candidate) => candidate.options.name === 'settings.plugins.tab')
  rendered.texts.length = 0
  tab.component({})

  /* The Plugins-page tab slot binds no `t` prop: the page must fall back to the
     locale-bound translator installed by apply(), not print raw keys. */
  assert.ok(rendered.texts.includes('工作区排序'), 'section title is localized')
  assert.ok(rendered.texts.includes('时间窗（分钟）'), 'the window setting row is localized')
  assert.ok(rendered.texts.includes('显示「活动会话」分组'), 'the visibility switch is localized')
  assert.equal(rendered.texts.includes('settings.title'), false, 'the title key was translated, not printed')
})

test('apply() wraps the shipped browser registration', () => {
  const entry = { component: WorkspaceBrowser }
  const ctx = fakeContext(entry)

  loaded.apply(ctx)

  assert.notEqual(entry.component, WorkspaceBrowser, 'the registration is wrapped')
  assert.equal(entry.component.__dshWorkspacePriority, true)
})

test('the wrapper prepends the working set and keeps the native order otherwise', () => {
  const sessions = {
    ids: ['s-open', 's-recent', 's-old'],
    byId: {
      /* Membership needs an observed run: only s-recent is running. */
      's-open': session('s-open', { updatedAt: now, running: true, retainedBy: { mainView: 1 } }),
      's-recent': session('s-recent', { updatedAt: now - minutes(3), running: true }),
      's-old': session('s-old', { updatedAt: now - minutes(600) }),
    },
    phase: 'ready',
    projectionsBySession: {},
  }
  const entry = { component: WorkspaceBrowser }
  const ctx = fakeContext(entry)
  loaded.apply(ctx)

  /* One stable snapshot: the projection keys on the native state identity. */
  const workspacesState = {
    items: [
      { workspaceId: 'ws-a', path: '/a', title: 'a', sessionIds: ['s-old'], createdAt: '', updatedAt: '' },
      { workspaceId: 'ws-b', path: '/b', title: 'b', sessionIds: ['s-recent'], createdAt: '', updatedAt: '' },
    ],
    archivedSessionIds: [],
  }

  /* Render the wrapper with the props the slot would supply. */
  entry.component({
    useStore: (selector) =>
      selector({ groupBy: 'workspace', orderBy: 'updated', groupExpansion: {}, sessionOrderByAccount: {} }),
    useSessions: (selector) => selector(sessions),
    useSessionStatus: (selector) => selector(new Map()),
    useWorkspaces: (selector) => selector(workspacesState),
    actions: {
      setGroupExpanded: () => {},
      retainAccountKeys: () => {},
      setSessionOrder: () => {},
      pinSessionOrder: () => {},
      syncSessionOrders: () => {},
    },
    useWorkspaceAccess: () => true,
    deleteWorkspace: () => Promise.resolve(),
    insertWorkspaceBefore: () => Promise.resolve(),
    startSession: () => {},
  })

  const passed = rendered.props
  assert.equal(typeof passed.useWorkspaces, 'function', 'the projection replaces the native hook')

  const items = passed.useWorkspaces((state) => state.items)
  assert.equal(items[0].workspaceId, loaded.__test.WORKING_ID, 'working set is first')
  assert.deepEqual(
    [...items[0].sessionIds].sort(),
    ['s-open', 's-recent'],
    'both running Sessions are members, and the open one is no longer excluded',
  )
  assert.match(items[0].title, /^活动会话 · 2$/)
  assert.equal([...items[0].sessionIds].includes('s-old'), false, 'the Session with no run and an old prompt stays out')
  assert.deepEqual([...items.slice(1).map((item) => item.workspaceId)], ['ws-b', 'ws-a'], 'recency order')
})

test('the wrapper keeps store writes of the virtual group out of the persisted account', async () => {
  const entry = { component: WorkspaceBrowser }
  const ctx = fakeContext(entry)
  loaded.apply(ctx)

  const calls = []
  const emptyWorkspaces = { items: [], archivedSessionIds: [] }
  entry.component({
    useStore: (selector) => selector({ groupBy: 'workspace', groupExpansion: {} }),
    useSessions: (selector) => selector({ ids: [], byId: {}, phase: 'ready', projectionsBySession: {} }),
    useSessionStatus: (selector) => selector(new Map()),
    useWorkspaces: (selector) => selector(emptyWorkspaces),
    actions: {
      setGroupExpanded: () => {},
      retainAccountKeys: (keys) => calls.push(['retain', keys]),
      setSessionOrder: (key) => calls.push(['setSessionOrder', key]),
      pinSessionOrder: (id, keys) => calls.push(['pin', keys]),
      syncSessionOrders: (orders) => calls.push(['sync', orders]),
    },
    useWorkspaceAccess: () => true,
    deleteWorkspace: () => Promise.resolve(),
    insertWorkspaceBefore: () => Promise.resolve(),
    startSession: () => {},
  })

  const passed = rendered.props
  passed.actions.setSessionOrder(loaded.__test.WORKING_ID, [], {})
  passed.actions.pinSessionOrder('s1', [loaded.__test.WORKING_ID, 'ws-a'], {})
  passed.actions.syncSessionOrders({ [loaded.__test.WORKING_ID]: ['s1'], 'ws-a': ['s1'] })

  assert.deepEqual(plain(calls), [
    ['pin', ['ws-a']],
    ['sync', { 'ws-a': ['s1'] }],
  ])
  /* Actions aimed at the virtual group never reach the Host. */
  assert.equal(await passed.deleteWorkspace(loaded.__test.WORKING_ID), undefined)
  assert.equal(await passed.insertWorkspaceBefore(loaded.__test.WORKING_ID), undefined)
})

test('the virtual group asks for no Workspace access, so it renders no new-session button', () => {
  const entry = { component: WorkspaceBrowser }
  const ctx = fakeContext(entry)
  loaded.apply(ctx)

  const requested = []
  entry.component({
    useStore: (selector) => selector({ groupBy: 'workspace', groupExpansion: {} }),
    useSessions: (selector) => selector({ ids: [], byId: {}, phase: 'ready', projectionsBySession: {} }),
    useSessionStatus: (selector) => selector(new Map()),
    useWorkspaces: (selector) => selector({ items: [], archivedSessionIds: [] }),
    actions: {
      setGroupExpanded: () => {},
      retainAccountKeys: () => {},
      setSessionOrder: () => {},
      pinSessionOrder: () => {},
      syncSessionOrders: () => {},
    },
    useWorkspaceAccess: (workspaceId, action) => {
      requested.push([workspaceId, action])
      return true
    },
    deleteWorkspace: () => Promise.resolve(),
    insertWorkspaceBefore: () => Promise.resolve(),
    startSession: () => {},
  })

  const passed = rendered.props
  /* The shipped row gates "+" on session/create and the drag handle on insertBefore. */
  assert.equal(passed.useWorkspaceAccess(loaded.__test.WORKING_ID, 'session/create'), false)
  assert.equal(passed.useWorkspaceAccess(loaded.__test.WORKING_ID, 'workspace/insertBefore'), false)
  assert.equal(passed.useWorkspaceAccess(loaded.__test.WORKING_ID, 'workspace/rename'), false)
  /* Real Workspaces keep their own answer, untouched. */
  assert.equal(passed.useWorkspaceAccess('ws-a', 'session/create'), true)
  assert.deepEqual(plain(requested), [['ws-a', 'session/create']])
})

test('the 0.4 wrapper does not require the removed renameWorkspace injection point', () => {
  const entry = { component: WorkspaceBrowser }
  const ctx = fakeContext(entry)
  loaded.apply(ctx)

  const props = {
    useStore: (selector) => selector({ groupBy: 'workspace', groupExpansion: {} }),
    useSessions: (selector) => selector({ ids: [], byId: {}, phase: 'ready', projectionsBySession: {} }),
    useSessionStatus: (selector) => selector(new Map()),
    useWorkspaces: (selector) => selector({ items: [], archivedSessionIds: [] }),
    actions: {
      setGroupExpanded: () => {},
      retainAccountKeys: () => {},
      setSessionOrder: () => {},
      pinSessionOrder: () => {},
      syncSessionOrders: () => {},
    },
    useWorkspaceAccess: () => true,
    deleteWorkspace: () => Promise.resolve(),
    insertWorkspaceBefore: () => Promise.resolve(),
    startSession: () => {},
  }

  /* DSH 0.4 removed WorkspaceBrowserInjected.renameWorkspace. The wrapper must
     render with the current prop set and leave the virtual group's edit action
     hidden through the access hook instead. */
  assert.doesNotThrow(() => entry.component(props))
  assert.equal(rendered.props.renameWorkspace, undefined)
  assert.equal(rendered.props.useWorkspaceAccess(loaded.__test.WORKING_ID, 'workspace/rename'), false)
})

test('the stylesheet swaps the folder glyph for a pin with collapsed and expanded variants', () => {
  const css = loaded.__test.CSS
  const row = '[data-row-key="workspace:__dsh_working_set__"]'
  assert.ok(css.includes(`${row} > span:first-of-type > svg{display:none}`), 'the folder glyph is hidden')
  assert.ok(css.includes('--dwbs-pin-closed:url('), 'collapsed pin is declared')
  assert.ok(css.includes('--dwbs-pin-open:url('), 'expanded pin is declared')
  assert.ok(css.includes(`${row} > span:first-of-type::before`), 'the pin paints in the icon slot')
  assert.ok(css.includes(`${row}[aria-expanded="true"] > span:first-of-type::before`), 'the expanded variant is state-driven')
  assert.ok(css.includes('mask-size:16px 16px'), 'the pin is sized like the native icon')
  assert.ok(
    css.includes('[data-row-key="workspace:__dsh_working_set__"] > span:nth-of-type(3) > span:first-child{font-weight:600}'),
    'the group label is bold',
  )
  /* Every row-scoped rule addresses the virtual group only. */
  const rowScoped = css.split('[data-row-key="workspace:').slice(1)
  assert.ok(rowScoped.length > 0 && rowScoped.every((part) => part.startsWith('__dsh_working_set__')))
})


test('settings saved under the pre-rename key still load', () => {
  /* An operator upgrading from dsh-workbench-sidebar keeps the window and switches. */
  const store = { 'dsh.workbench-sidebar.settings.v1': JSON.stringify({ windowMinutes: 30, workingGroup: false }) }
  const upgraded = loadBundle({
    localStorage: { getItem: (key) => store[key] ?? null, setItem: (key, value) => { store[key] = value } },
  })
  assert.deepEqual(plain(upgraded.exports.__test.readSettings()), {
    sortWorkspaces: true,
    workingGroup: false,
    windowMinutes: 30,
  })
  assert.equal(upgraded.exports.__test.SETTINGS_KEY, 'dsh.workspace-priority.settings.v1')
  assert.deepEqual(
    [...upgraded.exports.__test.LEGACY_SETTINGS_KEYS],
    ['dsh.workspace-highlight.settings.v1', 'dsh.workspace-autosort.settings.v1', 'dsh.workbench-sidebar.settings.v1'],
  )
})

test('the new settings key wins over the legacy one', () => {
  const store = {
    'dsh.workbench-sidebar.settings.v1': JSON.stringify({ windowMinutes: 30 }),
    'dsh.workspace-priority.settings.v1': JSON.stringify({ windowMinutes: 90 }),
  }
  const current = loadBundle({
    localStorage: { getItem: (key) => store[key] ?? null, setItem: (key, value) => { store[key] = value } },
  })
  assert.equal(current.exports.__test.readSettings().windowMinutes, 90)
})


test('settings saved under an intermediate rename key also load', () => {
  const store = { 'dsh.workspace-highlight.settings.v1': JSON.stringify({ windowMinutes: 45, sortWorkspaces: false }) }
  const upgraded = loadBundle({
    localStorage: { getItem: (key) => store[key] ?? null, setItem: (key, value) => { store[key] = value } },
  })
  assert.deepEqual(plain(upgraded.exports.__test.readSettings()), {
    sortWorkspaces: false,
    workingGroup: true,
    windowMinutes: 45,
  })
})
