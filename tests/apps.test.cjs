const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');

function setup() {
  const calls = [];
  const nativeSpecs = [];
  const window = {
    axtml: {
      call(...args) {
        calls.push(args);
        return Promise.resolve({});
      },
    },
    __axtmlWindowMode: false,
    XPShellSync: {
      isAuthority: true,
      nativeWindows: new Map(),
      addNativeWindow(spec) { nativeSpecs.push(spec); },
    },
    XPWindowManager: { nextId: 1, windows: [], focusedWindowId: null },
    document: {
      querySelector() { return null; },
      getElementById() { return null; },
    },
  };
  const context = vm.createContext({
    document: window.document,
    window,
    XPShellSync: window.XPShellSync,
    XPWindowManager: window.XPWindowManager,
  });
  vm.runInContext(readFileSync(require.resolve('../js/apps.js'), 'utf8'), context);
  return { apps: window.XPApps, calls, nativeSpecs };
}

test('native windows omit appId so AXTML applies the shared body class', () => {
  const { apps, calls, nativeSpecs } = setup();

  apps.open('ie');

  const createWindow = calls.find(([name]) => name === 'createWindow');
  assert.ok(createWindow);
  assert.equal(createWindow[1].app, 'ie');
  assert.equal(createWindow[1].appId, undefined);
  assert.equal(nativeSpecs[0].appId, undefined);
});
