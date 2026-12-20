const { test, expect } = require('@playwright/test');
const { en, uk } = require('../../packages/i18n/dist');

async function swipe(page, cover, direction) {
  const box = await cover.boundingBox();
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + direction * box.width * 0.43, y + (direction ? 2 : 65), { steps: 6 });
  await page.mouse.up();
}

for (const [language, t] of Object.entries({ en, uk })) test(`artwork gestures and immersive controls in ${language}`, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(language => localStorage.setItem('mosaicast.preferences.v1', JSON.stringify({
    version: 1, language, demoStarted: true, mode: 'demo', appearance: 'dark',
  })), language);
  await page.goto('/');
  const cover = page.getByTestId('album-cover');
  const large = page.getByTestId('large-cover');
  const button = name => (name === t.pause || name === t.play ? page.getByTestId('immersive') : page).getByRole('button', { name, exact: true });
  await expect(cover).toBeVisible();
  await cover.click();
  await expect(large).toHaveCount(0);
  await swipe(page, cover, 0);
  await expect(page.getByRole('button', { name: t.play, exact: true })).toBeVisible();
  await swipe(page, cover, -1);
  await expect(page.getByText('Light through the window', { exact: true })).toBeVisible();
  await swipe(page, cover, 1);
  await expect(page.getByText('A slower kind of Sunday', { exact: true })).toBeVisible();
  await cover.dblclick();
  await expect(large).toBeVisible();
  await swipe(page, large, 1);
  await expect(page.getByTestId('track-title')).toHaveText('The blue hour');
  await button(t.pause).click();
  await expect(button(t.play)).toBeEnabled();
  await large.dblclick();
  await expect(large).toHaveCount(0);
  await button(t.expandArt).click();
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(large).toBeInViewport({ ratio: 1 });
  await expect(button(t.play)).toBeInViewport({ ratio: 1 });
  await button(t.collapseArt).click();
  await expect(large).toHaveCount(0);
});

test('one swipe sends one command, stale artwork never replays it', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.addInitScript(() => localStorage.setItem('mosaicast.preferences.v1', JSON.stringify({
    version: 1, language: 'en', demoStarted: true, mode: 'device', address: '192.168.1.50',
  })));
  const commands = [];
  let offline = false;
  await page.route('http://127.0.0.1:8092/**', route => {
    const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type' };
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (request.url().endsWith('/command')) commands.push(request.postDataJSON().command);
    if (offline) return route.fulfill({ status: 503, headers, json: {} });
    return route.fulfill({ headers, json: {
      model: 'Example', features: { controls: ['power'], connectivity: [], sources: [{ id: 'usb', name: 'USB', networkPlayer: true }] },
      status: { power: 'on', input: 'usb' }, trackUnavailable: false,
      track: { title: 'This is a very long track title that should scroll inside the display', artist: 'Artist', album: 'Album', playback: 'play', elapsed: 10, duration: 90 },
    } });
  });
  await page.goto('/');
  const cover = page.getByTestId('album-cover');
  await expect(cover).toBeVisible();
  await swipe(page, cover, -1);
  await expect.poll(() => commands).toEqual([{ type: 'playback', value: 'next' }]);
  await page.getByRole('button', { name: en.expandArt }).click();
  await expect(page.getByTestId('large-cover')).toBeVisible();
  await expect.poll(() => page.getByTestId('track-title').evaluate(el => el.firstElementChild.getBoundingClientRect().left < el.getBoundingClientRect().left - 3)).toBe(true);
  offline = true;
  await expect(page.getByText(en.reconnecting)).toBeVisible({ timeout: 8500 });
  await expect(page.getByTestId('large-cover')).toHaveCount(0);
  await swipe(page, cover, 1);
  offline = false;
  await page.getByRole('button', { name: en.refresh }).click();
  await expect(page.getByRole('button', { name: en.expandArt })).toBeEnabled();
  expect(commands).toHaveLength(1);
});

test('tap and drag preview exact times and retain the selection in full screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => localStorage.setItem('mosaicast.preferences.v1', JSON.stringify({
    version: 1, language: 'en', demoStarted: true, mode: 'demo', appearance: 'dark',
  })));
  await page.goto('/');
  const line = page.getByRole('slider', { name: en.seek });
  await expect(line).toHaveAttribute('aria-valuenow', '42');
  await line.click();
  await expect(line).toHaveAttribute('aria-valuenow', '109');
  const box = await line.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + 22);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width + 10, box.y + 23, { steps: 12 });
  await expect(line).toHaveAttribute('aria-valuenow', '218');
  await page.mouse.move(box.x + 1, box.y + 22);
  await page.mouse.up();
  await expect(line).toHaveAttribute('aria-valuenow', '0');
  await page.getByTestId('album-cover').dblclick();
  const full = page.getByTestId('immersive').getByRole('slider', { name: en.seek });
  await expect(full).toHaveAttribute('aria-valuenow', '0');
  await full.click();
  await expect(full).toHaveAttribute('aria-valuenow', '109');
  await page.getByRole('button', { name: en.collapseArt }).click();
  await expect(line).toHaveAttribute('aria-valuenow', '109');
});

test('touching and holding the timeline previews without seeking until release', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => localStorage.setItem('mosaicast.preferences.v1', JSON.stringify({
    version: 1, language: 'en', demoStarted: true, mode: 'demo', appearance: 'dark',
  })));
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  await page.goto('/');
  const line = page.getByRole('slider', { name: en.seek });
  await expect(line).toHaveAttribute('aria-valuenow', '42');
  const box = await line.boundingBox();
  const touch = (type, fraction) => cdp.send('Input.dispatchTouchEvent', {
    type,
    touchPoints: fraction === undefined ? [] : [{
      x: box.x + 8 + (box.width - 16) * fraction,
      y: box.y + box.height / 2,
    }],
  });
  await touch('touchStart', 0.5);
  await expect(line).toHaveAttribute('aria-valuenow', '109');
  await page.waitForTimeout(1100);
  await expect(line).toHaveAttribute('aria-valuenow', '109');
  await touch('touchMove', 0.75);
  await expect(line).toHaveAttribute('aria-valuenow', /^(163|164)$/);
  await touch('touchCancel');
  await expect(line).toHaveAttribute('aria-valuenow', /^4\d$/);

  await touch('touchStart', 0.5);
  await touch('touchMove', 0.75);
  await touch('touchEnd');
  await expect(line).toHaveAttribute('aria-valuenow', /^(163|164)$/);
  await page.getByRole('button', { name: en.expandArt }).click();
  await expect(page.getByTestId('immersive').getByRole('slider', { name: en.seek }))
    .toHaveAttribute('aria-valuenow', /^(163|164|165)$/);
});
