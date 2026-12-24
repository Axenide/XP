const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');

test('a delayed window state cannot restore a window after its close event', () => {
  const windowListeners = new Map();
  const channels = [];
  const taskbarButtons = [];
  const taskbarApps = {
    set innerHTML(value) {
      taskbarButtons.length = 0;
    },
    appendChild(button) {
      taskbarButtons.push(button);
    },
  };
  const taskbar = { appendChild() {}, getClientRects: () => [{}] };
  const document = {
    querySelector(selector) {
      if (selector === '.xp-taskbar') return taskbar;
      if (selector === '.taskbar-apps') return taskbarApps;
      return null;
    },
    querySelectorAll() { return []; },
    createElement() {
      return {
        dataset: {},
        children: [],
        addEventListener() {},
        appendChild(child) { this.children.push(child); },
        setAttribute() {},
      };
    },
    addEventListener() {},
  };
  class MockBroadcastChannel {
    constructor() {
      channels.push(this);
      this.listeners = new Map();
    }

    addEventListener(type, listener) {
      this.listeners.set(type, listener);
    }

    postMessage() {}

    receive(data) {
      this.listeners.get('message')({ data });
    }
  }
  const window = {
    axtml: {},
    addEventListener(type, listener) {
      windowListeners.set(type, listener);
    },
    dispatchEvent(event) {
      windowListeners.get(event.type)(event);
    },
  };
  const context = vm.createContext({
    BroadcastChannel: MockBroadcastChannel,
    document,
    window,
    XPWindowManager: { windows: [], focusedWindowId: null },
  });

  vm.runInContext(readFileSync(require.resolve('../js/shell-sync.js'), 'utf8'), context);
  window.XPShellSync.init();
  window.XPShellSync.addNativeWindow({ id: '17', title: 'Minesweeper', icon: 'mine.png' });
  assert.equal(taskbarButtons.length, 1);

  window.dispatchEvent({ type: 'axtmlWindowClosed', id: '17' });
  channels[0].receive({
    topic: 'xp-window-state',
    payload: { id: '17', title: 'Minesweeper', icon: 'mine.png', showInTaskbar: true },
  });

  assert.equal(window.XPShellSync.nativeWindows.has('17'), false);
  assert.equal(taskbarButtons.length, 0);
});

test('drag input capture expands and restores the requested layer region', () => {
  const calls = [];
  const window = {
    axtml: {
      call(...args) {
        calls.push(args);
        return { catch() {} };
      },
    },
    addEventListener() {},
  };
  const context = vm.createContext({ window, document: {} });
  vm.runInContext(readFileSync(require.resolve('../js/shell-sync.js'), 'utf8'), context);
  window.XPShellSync.grabInput();
  window.XPShellSync.releaseInput();
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    ['setInputRegions', { band: 2, rects: [{ x: 0, y: 0, width: 99999, height: 99999 }] }],
    ['setInputRegions', null],
  ]);
});

test('external application windows share one taskbar button and relay activation', () => {
  const listeners = new Map();
  const buttons = [];
  const calls = [];
  const taskbarApps = {
    set innerHTML(value) {
      buttons.length = 0;
    },
    appendChild(button) {
      buttons.push(button);
    },
  };
  const taskbar = { appendChild() {}, getClientRects: () => [{}] };
  const document = {
    querySelector(selector) {
      if (selector === '.xp-taskbar') return taskbar;
      if (selector === '.taskbar-apps') return taskbarApps;
      return null;
    },
    querySelectorAll() { return []; },
    createElement() {
      return {
        children: [],
        listeners: new Map(),
        dataset: {},
        addEventListener(type, listener) { this.listeners.set(type, listener); },
        appendChild(child) { this.children.push(child); },
        setAttribute() {},
      };
    },
    addEventListener() {},
  };
  const window = {
    axtml: { call() { return Promise.resolve(); } },
    addEventListener(type, listener) { listeners.set(type, listener); },
    XPAxctlTaskbar: {
      activateGroup(groupId) {
        calls.push(groupId);
        return Promise.resolve();
      },
    },
  };
  const context = vm.createContext({
    document,
    window,
    XPWindowManager: {
      windows: [],
      focusedWindowId: null,
      minimizeWindow() { assert.fail('external windows must not be minimized'); },
    },
  });

  vm.runInContext(readFileSync(require.resolve('../js/shell-sync.js'), 'utf8'), context);
  window.XPShellSync.init();
  window.XPShellSync.setExternalWindows([
    {
      id: 'window-1',
      groupId: 'org.example.browser',
      appName: 'Browser',
      title: 'First tab',
      icon: 'data:image/png;base64,AA==',
      focused: true,
    },
    {
      id: 'window-2',
      groupId: 'org.example.browser',
      appName: 'Browser',
      title: 'Second tab',
      icon: 'data:image/png;base64,AA==',
      focused: false,
    },
  ]);

  assert.equal(buttons.length, 1);
  assert.match(buttons[0].className, /focused/);
  assert.equal(buttons[0].children[1].textContent, '2');
  assert.equal(buttons[0].children[2].textContent, 'Browser');
  window.XPShellSync.dispatchRequest({
    type: 'external-taskbar',
    groupId: 'org.example.browser',
  });
  assert.deepEqual(calls, ['org.example.browser']);
});

test('a grouped button takes the position of its earliest workspace window', () => {
  const buttons = [];
  const taskbarApps = {
    set innerHTML(value) {
      buttons.length = 0;
    },
    appendChild(button) {
      buttons.push(button);
    },
  };
  const taskbar = { appendChild() {}, getClientRects: () => [{}] };
  const document = {
    querySelector(selector) {
      if (selector === '.xp-taskbar') return taskbar;
      if (selector === '.taskbar-apps') return taskbarApps;
      return null;
    },
    querySelectorAll() { return []; },
    createElement() {
      return {
        children: [],
        listeners: new Map(),
        dataset: {},
        addEventListener() {},
        appendChild(child) { this.children.push(child); },
        setAttribute() {},
      };
    },
    addEventListener() {},
  };
  const window = {
    axtml: { call() { return Promise.resolve(); } },
    addEventListener() {},
  };
  const context = vm.createContext({
    document,
    window,
    XPWindowManager: { windows: [], focusedWindowId: null },
  });

  vm.runInContext(readFileSync(require.resolve('../js/shell-sync.js'), 'utf8'), context);
  window.XPShellSync.init();
  window.XPShellSync.setExternalWindows([
    { id: 'w1', groupId: 'browser', appName: 'Browser', title: 'First', icon: '', focused: false },
    { id: 'w2', groupId: 'browser', appName: 'Browser', title: 'Second', icon: '', focused: false },
    { id: 'w3', groupId: 'terminal', appName: 'Terminal', title: 'Shell', icon: '', focused: true },
  ]);

  assert.equal(buttons.length, 2);
  assert.equal(buttons[0].dataset.groupId, 'browser');
  assert.equal(buttons[0].children[1].textContent, '2');
  assert.equal(buttons[1].dataset.groupId, 'terminal');
  assert.match(buttons[1].className, /focused/);
});

test('native and external buttons interleave by placement', () => {
  const buttons = [];
  const taskbarApps = {
    set innerHTML(value) {
      buttons.length = 0;
    },
    appendChild(button) {
      buttons.push(button);
    },
  };
  const taskbar = { appendChild() {}, getClientRects: () => [{}] };
  const document = {
    querySelector(selector) {
      if (selector === '.xp-taskbar') return taskbar;
      if (selector === '.taskbar-apps') return taskbarApps;
      return null;
    },
    querySelectorAll() { return []; },
    createElement() {
      return {
        children: [],
        listeners: new Map(),
        dataset: {},
        addEventListener() {},
        appendChild(child) { this.children.push(child); },
        setAttribute() {},
      };
    },
    addEventListener() {},
  };
  const window = {
    axtml: { call() { return Promise.resolve(); } },
    addEventListener() {},
  };
  const context = vm.createContext({
    document,
    window,
    XPWindowManager: { windows: [], focusedWindowId: null },
  });

  vm.runInContext(readFileSync(require.resolve('../js/shell-sync.js'), 'utf8'), context);
  window.XPShellSync.init();
  window.XPShellSync.addNativeWindow({
    id: '7',
    title: 'Internet Explorer',
    icon: 'ie.png',
    app: 'ie',
    taskbarGroup: 'ie',
  });
  window.XPShellSync.setNativePlacements([
    { id: '7', workspaceIndex: 1, x: 900, y: 40 },
  ]);
  window.XPShellSync.setExternalWindows([
    { id: 'w1', groupId: 'terminal', appName: 'Terminal', title: 'Shell', icon: '', workspaceIndex: 0, x: 0, y: 0 },
    { id: 'w2', groupId: 'browser', appName: 'Browser', title: 'Web', icon: '', workspaceIndex: 1, x: 100, y: 20 },
  ]);

  assert.deepEqual(
    buttons.map(button => button.dataset.groupId),
    ['terminal', 'browser', 'ie'],
  );
});

test('windows without placement keep their previous order', () => {
  const buttons = [];
  const taskbarApps = {
    set innerHTML(value) {
      buttons.length = 0;
    },
    appendChild(button) {
      buttons.push(button);
    },
  };
  const taskbar = { appendChild() {}, getClientRects: () => [{}] };
  const document = {
    querySelector(selector) {
      if (selector === '.xp-taskbar') return taskbar;
      if (selector === '.taskbar-apps') return taskbarApps;
      return null;
    },
    querySelectorAll() { return []; },
    createElement() {
      return {
        children: [],
        listeners: new Map(),
        dataset: {},
        addEventListener() {},
        appendChild(child) { this.children.push(child); },
        setAttribute() {},
      };
    },
    addEventListener() {},
  };
  const window = {
    axtml: { call() { return Promise.resolve(); } },
    addEventListener() {},
  };
  const windowManager = {
    windows: [
      { id: 1, title: 'Notepad', icon: 'n.png', showInTaskbar: true, taskbarGroup: 'notepad' },
      { id: 2, title: 'Paint', icon: 'p.png', showInTaskbar: true, taskbarGroup: 'paint' },
    ],
    focusedWindowId: 1,
  };
  const context = vm.createContext({
    document,
    window,
    XPWindowManager: windowManager,
  });

  vm.runInContext(readFileSync(require.resolve('../js/shell-sync.js'), 'utf8'), context);
  window.XPShellSync.init();
  window.XPShellSync.setExternalWindows([
    { id: 'w1', groupId: 'term', appName: 'Term', title: 'T', icon: '' },
    { id: 'w2', groupId: 'web', appName: 'Web', title: 'W', icon: '' },
  ]);

  assert.deepEqual(
    buttons.map(button => button.dataset.groupId),
    ['notepad', 'paint', 'term', 'web'],
  );
});

test('XP-managed taskbar windows keep their minimize behavior', () => {
  const buttons = [];
  const taskbarApps = {
    set innerHTML(value) {
      buttons.length = 0;
    },
    appendChild(button) {
      buttons.push(button);
    },
  };
  const taskbar = { appendChild() {}, getClientRects: () => [{}] };
  const document = {
    querySelector(selector) {
      if (selector === '.xp-taskbar') return taskbar;
      if (selector === '.taskbar-apps') return taskbarApps;
      return null;
    },
    querySelectorAll() { return []; },
    createElement() {
      return {
        dataset: {},
        children: [],
        listeners: new Map(),
        addEventListener(type, listener) { this.listeners.set(type, listener); },
        appendChild(child) { this.children.push(child); },
        setAttribute() {},
      };
    },
    addEventListener() {},
  };
  let minimized = 0;
  const windowManager = {
    windows: [{ id: 5, title: 'Notepad', icon: 'notepad.png', showInTaskbar: true }],
    focusedWindowId: 5,
    minimizeWindow(id) {
      assert.equal(id, 5);
      minimized += 1;
    },
    restoreWindow() {},
    focusWindow() {},
  };
  const window = { addEventListener() {} };
  const context = vm.createContext({ document, window, XPWindowManager: windowManager });

  vm.runInContext(readFileSync(require.resolve('../js/shell-sync.js'), 'utf8'), context);
  window.XPShellSync.init();
  window.XPShellSync.renderTaskbar();
  buttons[0].listeners.get('click')();

  assert.equal(minimized, 1);
});

test('axtml start clicks the Start button and survives same-window focus', async () => {
  const listeners = new Map();
  const inputDebug = [];
  let menuOpen = false;
  let startButtonClicks = 0;
  const window = {
    axtml: {
      call(name, ...args) {
        if (name === '__inputDebug') {
          inputDebug.push(args[0]);
          return Promise.resolve(null);
        }
        const [command] = args;
        assert.deepEqual([name, command], ['hyprlandSendCommand', 'j/activewindow']);
        return Promise.resolve({ class: 'com.mitchellh.ghostty', title: 'terminal' });
      },
    },
    addEventListener(type, listener) { listeners.set(type, listener); },
    getComputedStyle() { return { display: menuOpen ? 'flex' : 'none' }; },
    setStartMenuVisible(open) { menuOpen = open; },
  };
  const startButton = {
    click() {
      startButtonClicks += 1;
      const isVisible = window.getComputedStyle().display !== 'none';
      window.setStartMenuVisible(!isVisible);
    },
  };
  const document = {
    querySelector(selector) {
      if (selector === '.xp-taskbar') return { getClientRects: () => [{}] };
      return null;
    },
    getElementById(id) { return id === 'start-button' ? startButton : null; },
    addEventListener() {},
  };
  const context = vm.createContext({ document, window });

  vm.runInContext(readFileSync(require.resolve('../js/shell-sync.js'), 'utf8'), context);
  window.XPShellSync.init();
  await Promise.resolve();
  const receiveCommand = listeners.get('axtmlCommand');
  const receiveFocus = listeners.get('hyprlandWindowFocus');

  receiveCommand({ command: 'unconfigured' });
  assert.equal(menuOpen, false);
  assert.equal(startButtonClicks, 0);
  receiveCommand({ command: 'start' });
  assert.equal(menuOpen, true);
  receiveFocus({ class: 'com.mitchellh.ghostty', title: 'terminal' });
  assert.equal(menuOpen, true);
  receiveCommand({ command: 'start' });
  assert.equal(menuOpen, false);
  receiveFocus({ class: 'com.mitchellh.ghostty', title: 'terminal' });
  assert.equal(menuOpen, false);
  receiveCommand({ command: 'start' });
  assert.equal(menuOpen, true);
  receiveFocus({ class: 'com.mitchellh.ghostty', title: 'terminal' });
  assert.equal(menuOpen, true);

  assert.deepEqual(
    inputDebug
      .filter(record => record.event === 'start-command-received')
      .map(record => record.commandId),
    [1, 2, 3],
  );
  assert.equal(inputDebug.filter(record => record.event === 'start-click-before').length, 3);

  receiveFocus({ class: 'org.mozilla.firefox', title: 'Browser' });
  assert.equal(menuOpen, false);
  receiveCommand({ command: 'start' });
  receiveFocus({ class: 'org.mozilla.firefox', title: 'Another browser window' });
  assert.equal(menuOpen, false);

  window.XPShellSync.authority = false;
  menuOpen = true;
  receiveCommand({ command: 'start' });
  assert.equal(menuOpen, true);
  assert.equal(startButtonClicks, 4);
});

test('a rejected hyprland lookup without Hyprland does not break the Start command', async () => {
  const listeners = new Map();
  let menuOpen = false;
  const window = {
    axtml: {
      call(name) {
        if (name === '__inputDebug') return Promise.resolve(null);
        return Promise.reject(new Error('hyprland not running'));
      },
    },
    addEventListener(type, listener) { listeners.set(type, listener); },
    setStartMenuVisible(open) { menuOpen = open; },
  };
  const document = {
    querySelector(selector) {
      if (selector === '.xp-taskbar') return { getClientRects: () => [{}] };
      return null;
    },
    getElementById(id) {
      if (id === 'start-button') {
        return { click() { window.setStartMenuVisible(!menuOpen); } };
      }
      return null;
    },
    addEventListener() {},
  };
  const context = vm.createContext({
    document,
    window,
    XPWindowManager: { windows: [], focusedWindowId: null },
  });
  vm.runInContext(readFileSync(require.resolve('../js/shell-sync.js'), 'utf8'), context);

  window.XPShellSync.init();
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));

  listeners.get('axtmlCommand')({ command: 'start' });
  assert.equal(menuOpen, true);
});
