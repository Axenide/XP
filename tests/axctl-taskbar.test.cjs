const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');

function setup({ host = true, authority = true, windowMode = false, call } = {}) {
  const listeners = new Map();
  const updates = [];
  const calls = [];
  const applicationUpdates = [];
  const unavailableCatalogs = [];
  const window = {
    axtml: host
      ? {
          call(...args) {
            calls.push(args);
            return call ? call(...args) : Promise.resolve({});
          },
        }
      : undefined,
    __axtmlWindowMode: windowMode,
    XPShellSync: {
      isAuthority: authority,
      setExternalWindows(windows) { updates.push(windows); },
    },
    XPStartMenuApps: {
      init() {},
      setApplications(applications) { applicationUpdates.push(applications); },
      setUnavailable() { unavailableCatalogs.push(true); },
    },
    addEventListener(type, listener) { listeners.set(type, listener); },
  };
  const document = { body: { dataset: { axWindowClass: 'axtml-nostyle' } } };
  const context = vm.createContext({
    document,
    window,
    setTimeout,
    clearTimeout,
  });
  vm.runInContext(readFileSync(require.resolve('../js/axctl-taskbar.js'), 'utf8'), context);
  return {
    adapter: window.XPAxctlTaskbar,
    applicationUpdates,
    calls,
    listeners,
    unavailableCatalogs,
    updates,
    window,
  };
}

test('web-only and non-authority views do not initialize axctl', () => {
  const web = setup({ host: false });
  web.adapter.init();
  assert.equal(web.adapter.active, false);
  assert.equal(web.calls.length, 0);

  const nonAuthority = setup({ authority: false });
  nonAuthority.adapter.init();
  assert.equal(nonAuthority.adapter.active, false);
  assert.equal(nonAuthority.calls.length, 0);

  const nativeWindow = setup({ windowMode: true });
  nativeWindow.adapter.init();
  assert.equal(nativeWindow.adapter.active, false);
  assert.equal(nativeWindow.calls.length, 0);
});

test('reuses an existing daemon and subscribes to its state stream', async () => {
  const adapterState = setup({
    call(method, ...args) {
      if (method === 'execRun') {
        return Promise.resolve({ code: 0, stdout: '/run/user/1000/axctl.sock' });
      }
      if (method === 'socketConnect') return Promise.resolve({ id: 12 });
      return Promise.resolve();
    },
  });
  adapterState.adapter.active = true;
  let trayRefreshes = 0;
  adapterState.adapter.refreshTrayItems = () => { trayRefreshes += 1; };
  adapterState.adapter.refreshApplications = () => {};

  await adapterState.adapter.connect();

  assert.equal(adapterState.adapter.subscriptionSocketId, 12);
  assert.equal(trayRefreshes, 1);
  assert.equal(adapterState.calls.some(([method]) => method === 'execSpawn'), false);
  const subscribe = adapterState.calls.find(([method]) => method === 'socketSend');
  assert.equal(subscribe[1], 12);
  assert.match(subscribe[2], /System\.Subscribe/);
});

test('starts axctl when its socket is absent and waits for readiness', async () => {
  let connectCount = 0;
  const adapterState = setup({
    call(method, ...args) {
      if (method === 'execRun') {
        return Promise.resolve({ code: 0, stdout: '/run/user/1000/axctl.sock' });
      }
      if (method === 'socketConnect') {
        connectCount += 1;
        return connectCount === 1
          ? Promise.reject(new Error('missing socket'))
          : Promise.resolve({ id: 22 });
      }
      if (method === 'execSpawn') return Promise.resolve({ id: 7 });
      return Promise.resolve();
    },
  });
  adapterState.adapter.active = true;
  adapterState.adapter.refreshTrayItems = () => {};
  adapterState.adapter.refreshApplications = () => {};

  await adapterState.adapter.connect();

  const spawn = adapterState.calls.find(([method]) => method === 'execSpawn');
  assert.deepEqual(JSON.parse(JSON.stringify(spawn[1].cmd)), ['axctl', 'daemon']);
  assert.equal(adapterState.adapter.daemonProcessId, '7');
  assert.equal(adapterState.adapter.subscriptionSocketId, 22);
});

test('external compositor windows are filtered and grouped by resolved app', async () => {
  const adapterState = setup();
  adapterState.adapter.resolveApplication = async identity => ({
    id: identity.includes('browser') ? 'org.example.browser.desktop' : 'other.desktop',
    name: identity.includes('browser') ? 'Browser' : 'Other',
    icon: 'browser-icon',
  });

  await adapterState.adapter.updateWindows([
    { id: '1', app_id: 'org.example.browser', title: 'One', is_focused: true },
    { id: '2', app_id: 'org.example.browser', title: 'Two', is_focused: false },
    { id: '3', app_id: 'axtml-nostyle', title: 'XP app', is_focused: false },
    { id: '4', app_id: 'dev.axtml.popup', title: 'Popup', is_focused: false },
  ]);

  assert.deepEqual(
    JSON.parse(JSON.stringify(adapterState.updates[0].map(windowData => [
      windowData.id,
      windowData.groupId,
      windowData.appName,
    ]))),
    [
      ['1', 'org.example.browser', 'Browser'],
      ['2', 'org.example.browser', 'Browser'],
    ],
  );
});

test('a group click focuses the first window or cycles without minimizing', async () => {
  const adapterState = setup({ host: false });
  const focused = [];
  adapterState.adapter.request = async (method, params) => focused.push([method, params.id]);
  adapterState.adapter.windows = [
    { id: '1', groupId: 'browser', focused: true },
    { id: '2', groupId: 'browser', focused: false },
    { id: '3', groupId: 'single', focused: true },
  ];

  await adapterState.adapter.activateGroup('browser');
  adapterState.adapter.windows[0].focused = false;
  adapterState.adapter.windows[1].focused = true;
  await adapterState.adapter.activateGroup('browser');
  await adapterState.adapter.activateGroup('single');

  assert.deepEqual(focused, [
    ['Window.Focus', '2'],
    ['Window.Focus', '1'],
  ]);
});

test('tray events update the real tray and supersede an older list snapshot', async () => {
  const adapterState = setup();
  const trayUpdates = [];
  const removedItems = [];
  let resolveSnapshot;
  adapterState.window.XPAxctlTray = {
    setItems(items) { trayUpdates.push(items); },
    removeItem(id) { removedItems.push(id); },
  };
  adapterState.adapter.subscriptionSocketId = 44;
  adapterState.adapter.request = () =>
    new Promise(resolve => {
      resolveSnapshot = resolve;
    });

  const refresh = adapterState.adapter.refreshTrayItems();
  adapterState.adapter.handleSocketData({
    id: 44,
    data: JSON.stringify({
      method: 'Event.TrayChanged',
      params: { type: 'changed', items: [{ id: 'new-item' }] },
    }),
  });
  adapterState.adapter.handleSocketData({
    id: 44,
    data: JSON.stringify({
      method: 'Event.TrayItemRemoved',
      params: { type: 'removed', id: 'old-item' },
    }),
  });
  resolveSnapshot([{ id: 'stale-item' }]);
  await refresh;

  assert.deepEqual(
    JSON.parse(JSON.stringify(trayUpdates)),
    [[{ id: 'new-item' }]],
  );
  assert.deepEqual(removedItems, ['old-item']);
});

test('the application catalog refresh requests Application.List', async () => {
  const adapterState = setup();
  const applications = [{ id: 'browser.desktop', name: 'Browser' }];
  const methods = [];
  adapterState.adapter.request = async method => {
    methods.push(method);
    return applications;
  };

  await adapterState.adapter.refreshApplications();

  assert.deepEqual(methods, ['Application.List']);
  assert.deepEqual(adapterState.applicationUpdates, [applications]);
});

test('application catalog events trigger a fresh list request', () => {
  const adapterState = setup();
  const refreshes = [];
  adapterState.adapter.subscriptionSocketId = 44;
  adapterState.adapter.refreshApplications = () => refreshes.push(true);

  adapterState.adapter.handleSocketData({
    id: 44,
    data: JSON.stringify({
      method: 'Event.ApplicationsChanged',
      params: { revision: 2 },
    }),
  });

  assert.deepEqual(refreshes, [true]);
});

test('subscription state is authoritative over canonical event params', async () => {
  const adapterState = setup();
  adapterState.adapter.resolveApplication = async identity => ({
    id: identity.includes('browser') ? 'org.example.browser.desktop' : 'other.desktop',
    name: identity.includes('browser') ? 'Browser' : 'Other',
    icon: 'browser-icon',
  });
  adapterState.adapter.subscriptionSocketId = 44;

  adapterState.adapter.handleSocketData({
    id: 44,
    data: JSON.stringify({
      method: 'Event.WindowClosed',
      params: { window_id: '1' },
      state: {
        windows: [{
          id: '2',
          app_id: 'org.example.browser',
          title: 'Two',
          is_focused: true,
          monitor_id: 'DP-1',
          pid: 42,
          width: 800,
          height: 600,
        }],
      },
    }),
  });
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));

  assert.deepEqual(
    JSON.parse(JSON.stringify(adapterState.updates[0].map(windowData => [
      windowData.id,
      windowData.groupId,
      windowData.appName,
      windowData.focused,
    ]))),
    [['2', 'org.example.browser', 'Browser', true]],
  );
});

test('external windows are ordered by workspace, unknown workspaces last', async () => {
  const adapterState = setup();
  adapterState.adapter.resolveApplication = async identity => ({
    id: `${identity}.desktop`,
    name: identity,
    icon: 'app-icon',
  });

  await adapterState.adapter.updateWindows(
    [
      { id: '1', app_id: 'org.example.one', title: 'One', workspace_id: 'ws-1' },
      { id: '2', app_id: 'org.example.two', title: 'Two', workspace_id: 'ws-2' },
      { id: '3', app_id: 'org.example.three', title: 'Three', workspace_id: 'ws-1' },
      { id: '4', app_id: 'org.example.four', title: 'Four', workspace_id: 'ws-unknown' },
    ],
    [{ id: 'ws-2' }, { id: 'ws-1' }],
  );

  assert.deepEqual(
    JSON.parse(JSON.stringify(adapterState.updates[0].map(windowData => windowData.id))),
    ['2', '1', '3', '4'],
  );
});

test('external windows are ordered by x then y within each workspace', async () => {
  const adapterState = setup();
  adapterState.adapter.resolveApplication = async identity => ({
    id: `${identity}.desktop`,
    name: identity,
    icon: 'app-icon',
  });

  await adapterState.adapter.updateWindows(
    [
      { id: '1', app_id: 'org.example.one', title: 'One', workspace_id: 'ws-a', x: 300, y: 10 },
      { id: '2', app_id: 'org.example.two', title: 'Two', workspace_id: 'ws-a', x: 100, y: 500 },
      { id: '3', app_id: 'org.example.three', title: 'Three', workspace_id: 'ws-a', x: 100, y: 20 },
      { id: '4', app_id: 'org.example.four', title: 'Four', workspace_id: 'ws-b', x: 9999, y: 9999 },
    ],
    [{ id: 'ws-b' }, { id: 'ws-a' }],
  );

  assert.deepEqual(
    JSON.parse(JSON.stringify(adapterState.updates[0].map(windowData => windowData.id))),
    ['4', '3', '2', '1'],
  );
});

test('windows without reported geometry keep their relative order at the origin', async () => {
  const adapterState = setup();
  adapterState.adapter.resolveApplication = async identity => ({
    id: `${identity}.desktop`,
    name: identity,
    icon: 'app-icon',
  });

  await adapterState.adapter.updateWindows(
    [
      { id: '1', app_id: 'org.example.one', title: 'One', workspace_id: 'ws-a', x: 50, y: 0 },
      { id: '2', app_id: 'org.example.two', title: 'Two', workspace_id: 'ws-a' },
      { id: '3', app_id: 'org.example.three', title: 'Three', workspace_id: 'ws-a' },
    ],
    [{ id: 'ws-a' }],
  );

  assert.deepEqual(
    JSON.parse(JSON.stringify(adapterState.updates[0].map(windowData => windowData.id))),
    ['2', '3', '1'],
  );
});

test('native XP windows are matched to axctl windows and excluded from externals', async () => {
  const adapterState = setup();
  const placements = [];
  adapterState.window.XPShellSync.nativeWindows = new Map([
    ['5', { id: '5', title: 'Internet Explorer', app: 'ie' }],
    ['6', { id: '6', title: 'Untitled - Notepad', app: 'notepad' }],
  ]);
  adapterState.window.XPShellSync.setNativePlacements = value => placements.push(value);
  adapterState.adapter.resolveApplication = async identity => ({
    id: `${identity}.desktop`,
    name: identity,
    icon: 'app-icon',
  });

  await adapterState.adapter.updateWindows(
    [
      { id: '0xAAA', app_id: 'dev.axtml.ie', title: 'Internet Explorer', workspace_id: 'ws-2', x: 900, y: 40 },
      { id: '0xBBB', app_id: 'org.example.term', title: 'Term', workspace_id: 'ws-1', x: 10, y: 10 },
      { id: '0xCCC', app_id: 'dev.axtml.paint', title: 'Untitled - Paint', workspace_id: 'ws-1', x: 30, y: 30 },
    ],
    [{ id: 'ws-1' }, { id: 'ws-2' }],
  );

  assert.deepEqual(JSON.parse(JSON.stringify(placements)), [[{
    id: '5',
    workspaceId: 'ws-2',
    workspaceIndex: 1,
    x: 900,
    y: 40,
  }]]);
  assert.deepEqual(
    JSON.parse(JSON.stringify(adapterState.updates[0].map(windowData => windowData.id))),
    ['0xBBB', '0xCCC'],
  );
});

test('native placement falls back to appId when titles diverge', async () => {
  const adapterState = setup();
  const placements = [];
  adapterState.window.XPShellSync.nativeWindows = new Map([
    ['7', { id: '7', title: 'Internet Explorer', appId: 'dev.axtml.ie' }],
  ]);
  adapterState.window.XPShellSync.setNativePlacements = value => placements.push(value);
  adapterState.adapter.resolveApplication = async identity => ({
    id: `${identity}.desktop`,
    name: identity,
    icon: 'app-icon',
  });

  await adapterState.adapter.updateWindows(
    [
      { id: '0xDDD', app_id: 'dev.axtml.ie', title: 'Renamed title', workspace_id: 'ws-1', x: 5, y: 6 },
    ],
    [{ id: 'ws-1' }],
  );

  assert.deepEqual(JSON.parse(JSON.stringify(placements)), [[{
    id: '7',
    workspaceId: 'ws-1',
    workspaceIndex: 0,
    x: 5,
    y: 6,
  }]]);
  assert.deepEqual(JSON.parse(JSON.stringify(adapterState.updates[0])), []);
});

test('native windows sharing the shell class are matched by title, shell excluded', async () => {
  const adapterState = setup();
  const placements = [];
  adapterState.window.XPShellSync.nativeWindows = new Map([
    ['5', { id: '5', title: 'Internet Explorer', appId: 'axtml-nostyle' }],
    ['6', { id: '6', title: 'Untitled - Notepad', appId: 'axtml-nostyle' }],
  ]);
  adapterState.window.XPShellSync.setNativePlacements = value => placements.push(value);
  adapterState.adapter.resolveApplication = async identity => ({
    id: `${identity}.desktop`,
    name: identity,
    icon: 'app-icon',
  });

  await adapterState.adapter.updateWindows(
    [
      { id: '0x0', app_id: 'axtml-nostyle', title: 'Windows XP', workspace_id: 'ws-1', x: 0, y: 0 },
      { id: '0xAAA', app_id: 'axtml-nostyle', title: 'Internet Explorer', workspace_id: 'ws-2', x: 900, y: 40 },
      { id: '0xBBB', app_id: 'org.example.term', title: 'Term', workspace_id: 'ws-1', x: 10, y: 10 },
    ],
    [{ id: 'ws-1' }, { id: 'ws-2' }],
  );

  assert.deepEqual(JSON.parse(JSON.stringify(placements)), [[{
    id: '5',
    workspaceId: 'ws-2',
    workspaceIndex: 1,
    x: 900,
    y: 40,
  }]]);
  assert.deepEqual(
    JSON.parse(JSON.stringify(adapterState.updates[0].map(windowData => windowData.id))),
    ['0xBBB'],
  );
});

test('same-title native windows sharing the class pair in order', async () => {
  const adapterState = setup();
  const placements = [];
  adapterState.window.XPShellSync.nativeWindows = new Map([
    ['5', { id: '5', title: 'Internet Explorer', appId: 'axtml-nostyle' }],
    ['8', { id: '8', title: 'Internet Explorer', appId: 'axtml-nostyle' }],
  ]);
  adapterState.window.XPShellSync.setNativePlacements = value => placements.push(value);
  adapterState.adapter.resolveApplication = async identity => ({
    id: `${identity}.desktop`,
    name: identity,
    icon: 'app-icon',
  });

  await adapterState.adapter.updateWindows(
    [
      { id: '0xAAA', app_id: 'axtml-nostyle', title: 'Internet Explorer', workspace_id: 'ws-1', x: 100, y: 10 },
      { id: '0xBBB', app_id: 'axtml-nostyle', title: 'Internet Explorer', workspace_id: 'ws-1', x: 900, y: 10 },
    ],
    [{ id: 'ws-1' }],
  );

  assert.deepEqual(
    JSON.parse(JSON.stringify(placements[0].map(placement => [placement.id, placement.x]))),
    [['5', 100], ['8', 900]],
  );
  assert.deepEqual(JSON.parse(JSON.stringify(adapterState.updates[0])), []);
});

test('a newer application catalog snapshot supersedes an older request', async () => {
  const adapterState = setup();
  const responses = [];
  adapterState.adapter.request = () =>
    new Promise(resolve => responses.push(resolve));

  const olderRefresh = adapterState.adapter.refreshApplications();
  const newerRefresh = adapterState.adapter.refreshApplications();
  responses[1]([{ id: 'new.desktop', name: 'New' }]);
  await newerRefresh;
  responses[0]([{ id: 'old.desktop', name: 'Old' }]);
  await olderRefresh;

  assert.deepEqual(
    adapterState.applicationUpdates.map(applications => applications[0].id),
    ['new.desktop'],
  );
});
