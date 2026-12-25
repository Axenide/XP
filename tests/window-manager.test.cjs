const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');

function setup(call, windowMode = true) {
  const win = {
    id: 1,
    title: 'Notepad',
    element: {
      classList: { toggle() {}, add() {}, remove() {} },
      querySelector: () => null,
    },
  };
  const window = {
    __axtmlWindowMode: windowMode,
    __axtmlWindowAppId: 'axtml-nostyle',
    axtml: { call },
    addEventListener() {},
    dispatchEvent() {},
    XPShellSync: {
      publishWindow() {},
      observeWindow() {},
      renderTaskbar() {},
      publish() {},
    },
  };
  const context = vm.createContext({
    document: {
      addEventListener() {},
      createElement() {
        return {
          className: '',
          id: '',
          dataset: {},
          style: {},
          innerHTML: '',
          classList: { add() {}, remove() {}, toggle() {} },
          addEventListener() {},
          querySelector: () => ({ addEventListener() {} }),
          querySelectorAll: () => [],
        };
      },
      body: { appendChild() {} },
    },
    window,
    XPShellSync: window.XPShellSync,
    CustomEvent,
    setTimeout,
    clearTimeout,
  });
  vm.runInContext(readFileSync(require.resolve('../js/window-manager.js'), 'utf8'), context);
  const manager = window.XPWindowManager;
  manager.windows = [win];
  return { manager, win };
}

test('native state falls back when the Hyprland lookup rejects', async () => {
  const { manager, win } = setup(name =>
    name === 'hyprlandSendCommand'
      ? Promise.reject(new Error('hyprland not running'))
      : Promise.resolve(),
  );

  await manager.syncNativeState(0, {
    maximized: true,
    fullscreen: false,
    tiled: false,
    floating: true,
  });

  assert.equal(win.maximized, true);
  assert.equal(win.floating, true);
  assert.deepEqual(
    JSON.parse(JSON.stringify(win.nativeState)),
    { maximized: true, fullscreen: false, tiled: false, floating: true },
  );
});

test('native state uses the matching Hyprland client when available', async () => {
  const { manager, win } = setup(name =>
    name === 'hyprlandSendCommand'
      ? Promise.resolve([
          { class: 'other-app', title: 'Other', fullscreen: 0, floating: true },
          { class: 'axtml-nostyle', title: 'Notepad', fullscreen: 2, floating: false },
        ])
      : Promise.resolve(),
  );

  await manager.syncNativeState(0, {
    maximized: false,
    fullscreen: false,
    tiled: true,
    floating: true,
  });

  assert.equal(win.fullscreen, true);
  assert.equal(win.floating, false);
  assert.equal(win.tiled, false);
});

test('native windows carry the native-window class, web windows do not', () => {
  const native = setup(() => Promise.resolve(), true);
  native.manager.nextId = 50;
  const nativeId = native.manager.createWindow({ title: 'T', icon: 'i.png', content: '' });
  const nativeElement = native.manager.windows.find(item => item.id === nativeId).element;
  assert.match(nativeElement.className, /native-window/);

  const web = setup(() => Promise.resolve(), false);
  web.manager.nextId = 50;
  const webId = web.manager.createWindow({ title: 'T', icon: 'i.png', content: '' });
  const webElement = web.manager.windows.find(item => item.id === webId).element;
  assert.doesNotMatch(webElement.className, /native-window/);
});
