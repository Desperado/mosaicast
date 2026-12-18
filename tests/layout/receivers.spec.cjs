const { test, expect } = require('@playwright/test');
const { en, uk } = require('../../packages/i18n/dist');

for (const [language, t] of Object.entries({ en, uk })) test(`saved receivers, external changes and switching in ${language}`, async ({ page }) => {
  const first = { host: '192.168.1.50', model: 'RX-A2A' };
  const second = { host: '192.168.1.51', model: 'RX-V4A' };
  const key = 'mosaicast.preferences.v1';
  await page.setViewportSize({ width: 375, height: 667 });
  await page.addInitScript(({ key, language, first, second }) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({
      version: 1, language, demoStarted: true, mode: 'device', address: first.host, receivers: [first, second],
    }));
  }, { key, language, first, second });
  const prefs = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)), key);
  const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type' };
  const requests = [];
  let offline = true, title = 'First track';
  await page.route('http://127.0.0.1:8092/**', async route => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    requests.push(new URL(req.url()).pathname);
    const device = req.postDataJSON().host === first.host ? first : second;
    if (device === second && offline) return route.fulfill({ status: 503, headers, json: {} });
    return route.fulfill({ headers, json: {
      model: device.model, features: { controls: ['power'], connectivity: [], sources: [{ id: 'usb', name: 'USB', networkPlayer: true }] },
      status: { power: 'on', input: 'usb' }, trackUnavailable: false,
      track: { title: device === first ? title : 'Second room', artist: 'Artist', album: 'Album', playback: 'play', elapsed: 10, duration: 90 },
    } });
  });
  const button = name => page.getByRole('button', { name, exact: true });
  const track = name => page.getByTestId('playback-panel').getByText(name, { exact: true });
  await page.goto('/');
  await expect(track(title)).toBeVisible();
  title = 'Changed from another remote';
  await expect(page.getByRole('progressbar', { name: t.nowPlaying })).toHaveAttribute('aria-valuenow', /^1[1-3]$/, { timeout: 3000 });
  await expect(track(title)).toBeVisible({ timeout: 8500 });
  await button(t.rooms).click();
  await button(`${second.model} · ${second.host}`).click();
  await expect(page.getByText(t.connectError, { exact: true }).filter({visible:true}).first()).toBeVisible();
  expect((await prefs()).address).toBe(first.host);
  await page.goto('/');
  await expect(track(title)).toBeVisible();
  offline = false;
  await button(t.rooms).click();
  await button(`${second.model} · ${second.host}`).click();
  await expect(page).toHaveURL(/\/listen$/);
  await expect(track('Second room')).toBeVisible();
  await page.goto('/');
  await expect(track('Second room')).toBeVisible();
  await button(t.rooms).click();
  await button(t.addDevice).click();
  await button(`${t.forgetReceiver} · ${first.host}`).click();
  await button(t.forgetReceiver).click();
  await expect.poll(async () => (await prefs()).receivers).toEqual([second]);
  await page.goto('/');
  await expect(track('Second room')).toBeVisible();
  await button(t.rooms).click();
  await expect(button(`${first.model} · ${first.host}`)).toHaveCount(0);
  await button(t.addDevice).click();
  await button(`${t.forgetReceiver} · ${second.host}`).click();
  await button(t.forgetReceiver).click();
  await expect.poll(async () => (await prefs()).address).toBe('');
  expect((await prefs()).receivers).toEqual([]);
  const count = requests.length;
  await page.goto('/');
  await expect(page.getByText(t.disconnected, { exact: true })).toBeVisible();
  expect(requests.length).toBe(count);
  expect([...new Set(requests)]).toEqual(['/read']);
});

for (const [language, t] of Object.entries({ en, uk })) test(`connection loss shows a non-blocking banner and recovers in ${language}`, async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.clock.install();
  await page.addInitScript(language => {
    localStorage.setItem('mosaicast.preferences.v1', JSON.stringify({
      version: 1, language, demoStarted: true, mode: 'device', address: '192.168.1.50',
    }));
  }, language);
  const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type' };
  let failure, volume = 12;
  const requests = [];
  await page.route('http://127.0.0.1:8092/**', route => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    requests.push(new URL(req.url()).pathname);
    if (failure === 'bridge') return route.abort();
    if (failure === 'receiver') return route.fulfill({ status: 503, headers, json: {} });
    return route.fulfill({ headers, json: {
      model: 'RX-A2A', features: { controls: ['power', 'volume'], volumeRange: { min: 0, max: 80, step: 1 }, connectivity: [], sources: [{ id: 'cd', name: 'CD' }] },
      status: { power: 'on', input: 'cd', volume }, trackUnavailable: false,
    } });
  });
  const button = name => page.getByRole('button', { name, exact: true });
  const power = button(t.standby);
  const banner = page.getByRole('alert');
  await page.goto('/');
  await expect(power).toBeEnabled();
  failure = 'receiver';
  await page.clock.fastForward(6000);
  await expect(banner).toHaveText(t.reconnecting);
  await expect(button(t.errorDetails)).toHaveCount(0);
  await expect(power).toBeDisabled();
  await expect(button(t.settings)).toBeEnabled();
  failure = undefined;
  volume = 18;
  await page.clock.fastForward(6000);
  await expect(banner).toHaveCount(0);
  await expect(power).toBeEnabled();
  await expect(page.getByRole('slider')).toHaveAttribute('aria-valuenow', '18');

  failure = 'bridge';
  await button(t.refresh).click();
  await expect(banner).toHaveText(t.reconnectingBridge);
  failure = undefined;
  await button(t.refresh).click();
  await expect(banner).toHaveCount(0);
  await expect(power).toBeEnabled();
  expect(requests).toEqual(Array(5).fill('/read'));
});
