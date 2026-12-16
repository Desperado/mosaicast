import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { demoTransport } from '../app/demo.js';
import { createServer } from './server.js';

// Exercise the bundled app and preview proxy using only an in-memory receiver.
const demo = demoTransport();
const tracks = Array.from({ length: 18 }, (_, i) => ({
  track: 'Song ' + (i + 1) + ' · ' + 'Long recording title '.repeat(5),
  artist: 'Example artist', album: 'Example album'
}));
const server = createServer(async url => {
  const request = new URL(url);
  const route = request.pathname.split('/').slice(-2).join('/');
  if (route === 'netusb/getPlayQueue') {
    return Response.json({ response_code: 0, index: 0, max_line: tracks.length, playing_index: 10, track_info: tracks });
  }
  return Response.json(await demo('', route, Object.fromEntries(request.searchParams)));
});

const browser = await chromium.launch();
try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  for (const locale of ['en-US', 'uk-UA']) {
    const page = await browser.newPage({ locale });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.name));
    await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await page.addInitScript(() => localStorage.setItem('yamaha-host', '192.168.1.20'));
    await page.goto(origin);
    await page.locator('#connection-badge').getByText('YAMAHA CONNECTED').waitFor();
    await page.locator('#now-playing').click();
    await page.locator('#menu[aria-busy=false]').waitFor({ state: 'attached' });
    await page.locator('#open-playlist').click();
    await page.locator('#playlist-tracks li[aria-current=true]').waitFor();
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await page.locator('#playlist-tracks li').count(), 8);
    assert.match(await page.locator('#playlist-tracks li[aria-current=true]').textContent(), /Song 11 /);
    for (const width of [1280, 1920]) {
      await page.setViewportSize({ width, height: width * 9 / 16 });
      const issues = [];
      const themes = await page.locator('#theme-options .theme-option').evaluateAll(options => options.map(button => button.id));
      assert.equal(themes.length, 9);
      for (const theme of themes) {
        await page.evaluate(id => {
          document.getElementById(id).click();
          document.querySelector('main').scrollTop = 0;
          document.getElementById('playlist-refresh').click();
        }, theme);
        await page.locator('#playlist-tracks li[aria-current=true]').waitFor();
        const fits = await page.evaluate(async () => {
          await document.fonts.ready;
          const panel = document.getElementById('playlist-panel');
          const box = panel.getBoundingClientRect();
          const main = document.querySelector('main').getBoundingClientRect();
          const player = document.getElementById('player').getBoundingClientRect();
          return box.top >= main.top - 1 && box.bottom <= Math.min(main.bottom, player.top) + 1 && panel.scrollWidth <= panel.clientWidth;
        });
        if (!fits) issues.push(theme);
      }
      console.log('Layout', locale, width, 'overflow', issues.join(', ') || 'none');
      assert.deepEqual(issues, []);
    }
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#open-playlist').evaluate(el => el === document.activeElement), true);
    assert.equal(await page.locator('#playlist-panel').isVisible(), false);
    assert.deepEqual(errors, []);
    await page.close();
  }
} finally {
  server.close();
  await browser.close();
}
