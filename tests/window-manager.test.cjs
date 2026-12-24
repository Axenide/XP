const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');

function setup(call) {
  const win = {
    id: 1,
    title: 'Notepad',
    element: {
      classList: { toggle() {} },
      querySelector: () => null,
    },
  };
  const window = {
    __axtmlWindowMode: true,
    __axtmlWindowAppId: 'axtml-nostyle',
    axtml: { call },
    addEventListener() {},
    dispatchEvent() {},
    XPShellSync: { publishWindow() {} },
  };
  const context = vm.createContext({
    document: { addEventListener() {} },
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
