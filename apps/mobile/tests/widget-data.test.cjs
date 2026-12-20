const test = require('node:test');
const assert = require('node:assert/strict');
const { playerCard } = require('../src/state/widget-data.ts');

test('widget shares bounded display metadata and only runs a valid playing clock', () => {
  const track = { title: 'X'.repeat(500), artist: 'A', album: 'B', playback: 'play', duration: 120, elapsed: 45, artwork: 'receiver-only' };
  const make = changes => playerCard({ ...track, ...changes }, 'Last track', 'Demo', 60000);
  assert.deepEqual(make({}), { title: 'X'.repeat(120), artist: 'A · B', playing: true, label: 'Last track', status: 'Demo', start: 15000, end: 135000 });
  for (const change of [{ playback: 'pause' }, { elapsed: 120 }, { duration: 0 }, { elapsed: -1 }]) assert.equal(make(change).end, undefined);
});

const { redirectWidget, demoWidgetTap, registerWidget } = require('../src/state/widget-actions.ts');
test('widget accepts a single matching action and ignores arbitrary, stale and repeated links', () => {
  const calls = [];
  const base = 'demo-';
  const links = { previous: base + 'a', toggle: base + 'b', next: base + 'c' };
  assert.equal(redirectWidget('mosaicast:///listen?widget=old'), '/listen');
  assert.equal(redirectWidget('mosaicast:///listen'), undefined);
  for (const [action, playing, expected] of [['previous', true, 'previous'], ['toggle', true, 'pause'], ['toggle', false, 'play'], ['next', false, 'next']]) {
    const cleanup = registerWidget(links, playing, value => calls.push(value));
    redirectWidget('mosaicast:///listen?widget=' + links[action]);
    demoWidgetTap('receiver-a');
    assert.deepEqual(calls, []);
    demoWidgetTap(links[action]);
    demoWidgetTap(links[action]);
    cleanup();
    assert.deepEqual(calls.splice(0), [expected]);
  }
  registerWidget(links, false, value => calls.push(value))();
  demoWidgetTap(links.previous);
  assert.deepEqual(calls, []);
});

test('widget body opens Listen while controls use only native interaction targets', () => {
  const { transformSync } = require('esbuild');
  const { readFileSync } = require('node:fs');
  const { runInNewContext } = require('node:vm');
  const buttons = { previous: 'receiver-a', toggle: 'receiver-b', next: 'receiver-c' };
  const props = { buttons, labels: buttons, link: 'mosaicast-dev:///listen' };
  for (const suffix of ['.ios', '']) {
    const source = readFileSync(require.resolve('../src/components/player-widget' + suffix + '.tsx'), 'utf8');
    const { code } = transformSync(source, { loader: 'tsx', jsxFactory: 'h', format: 'cjs' });
    const module = {};
    const factory = (_, render) => render;
    runInNewContext(code, {
      module, h: (type, props, ...children) => ({ type, ...props, children }),
      require: name => name === 'expo-widgets' ? { createWidget: factory, createLiveActivity: factory }
        : name.endsWith('/modifiers') ? new Proxy({}, { get: (_, key) => (value, options) =>
          key === 'createModifier' ? { key: value, ...options } : { key, value } })
        : new Proxy({}, { get: (_, key) => key }),
    });
    const { widget, activity } = module.exports;
    const home = widget(props);
    assert.ok(home.modifiers.some(m => m.key === (suffix ? 'widgetURL' : 'openURL') && m.value === props.link));
    const live = activity?.(props, { isStale: true });
    if (live) {
      const fresh = activity({ ...props, title: 'Sunday', playing: true, cover: 'art' }, { isStale: false });
      assert.equal(fresh.compactLeading.uiImage, 'art');
      assert.equal(fresh.compactTrailing.children.find(node => node.type === 'Text').children[0], 'Sunday');
      assert.equal(live.compactTrailing.systemName, 'clock');
    }
    for (const view of live ? [home, live.banner, live.expandedBottom] : [home]) {
      const targets = [];
      function visit(node) {
        if (!node || typeof node !== 'object') return;
        assert.notEqual(node.type, 'Link');
        if (node.type === 'Button') targets.push(node.target);
        for (const m of node.modifiers ?? []) {
          if (m.key === 'clickable') targets.push(m.target);
          if (node !== home) assert.ok(!['openURL', 'widgetURL'].includes(m.key));
        }
        node.children.forEach(visit);
      }
      visit(view);
      assert.deepEqual(targets, Object.values(buttons));
    }
  }
});
