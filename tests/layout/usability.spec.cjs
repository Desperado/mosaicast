const { test, expect } = require('@playwright/test');
const { en, uk } = require('../../packages/i18n/dist/index.js');

const button = (page, name) => page.getByRole('button', { name, exact: true });

test('first launch leads to connection, with a way back to demo', async ({ page }) => {
  await page.goto('/');
  await button(page, en.discoveryTitle).click({ timeout: 3500 });
  await expect(page.getByRole('textbox', { name: en.ipAddress })).toBeVisible();
  await button(page, en.back).click();
  await button(page, en.tryDemo).click();
  await expect(button(page, en.play)).toBeEnabled();
});

test('standby offers one power action and explains disabled inputs', async ({ page }) => {
  await page.goto('/');
  await button(page, en.tryDemo).click();
  await button(page, en.standby).click();
  await expect(button(page, en.powerOn)).toHaveCount(1, { timeout: 3500 });
  await expect(page.getByText(en.nowPlaying, { exact: true })).toHaveCount(0);
  await button(page, en.sources).click();
  await expect(page.getByText(en.standbySources, { exact: true })).toBeVisible();
  await button(page, en.close).last().click();
  const power = page.getByTestId('playback-panel').getByRole('button', { name: en.powerOn, exact: true });
  await expect(power).toBeInViewport({ ratio: 1 });
  await power.click();
  await expect(button(page, en.play)).toBeEnabled();
});

test('retry a saved Yamaha after cold launch fails without sending commands', async ({ page }) => {
  const address = '192.168.1.40';
  await page.addInitScript(address => localStorage.setItem('mosaicast.preferences.v1', JSON.stringify({
    version: 1, language: 'en', demoStarted: true, mode: 'device', appearance: 'light', address,
  })), address);
  const requests = [];
  await page.route('http://127.0.0.1:8092/**', route => {
    const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type' };
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ headers });
    requests.push({ path: new URL(request.url()).pathname, host: request.postDataJSON().host });
    if (requests.length === 1) return route.fulfill({ headers, status: 503, json: {} });
    return route.fulfill({ headers, json: {
      model: 'Living room Yamaha', features: { controls: ['power'], sources: [] },
      status: { power: 'standby', input: 'cd' }, trackUnavailable: false,
    } });
  });
  await page.goto('/');
  await expect(page.getByText(address, { exact: true })).toBeVisible({ timeout: 3500 });
  await button(page, 'Try again').click();
  await expect(page.getByText('Living room Yamaha')).toBeVisible();
  expect(requests).toEqual([{ path: '/read', host: address }, { path: '/read', host: address }]);
});

test('language and appearance persist after reopening settings', async ({ page }) => {
  await page.goto('/');
  await button(page, en.tryDemo).click();
  await button(page, en.settings).click();
  const pickers = page.getByRole('combobox');
  await pickers.filter({ has: page.getByRole('option', { name: en.dark, exact: true }) }).selectOption('dark');
  await pickers.filter({ has: page.getByRole('option', { name: en.ukrainian, exact: true }) }).selectOption('uk');
  await expect(button(page, uk.connection)).toBeVisible();
  await button(page, uk.back).click();
  await page.goto('/');
  await button(page, uk.settings).click();
  await expect(pickers.filter({ has: page.getByRole('option', { name: uk.dark, exact: true }) })).toHaveValue('dark');
  await expect(pickers.filter({ has: page.getByRole('option', { name: uk.ukrainian, exact: true }) })).toHaveValue('uk');
});
