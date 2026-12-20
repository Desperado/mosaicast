const { test, expect } = require('@playwright/test');
const { en, uk } = require('../../packages/i18n/dist');

for (const [language, t] of Object.entries({ en, uk })) test('recent inputs and live demo queue ' + language, async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.addInitScript(language => {
    if (!localStorage.getItem('mosaicast.preferences.v1')) localStorage.setItem('mosaicast.preferences.v1', JSON.stringify({
      version: 1, language, demoStarted: true, mode: 'demo', appearance: 'dark',
    }));
  }, language);
  await page.goto('/');
  const button = name => page.getByRole('button', { name, exact: true });
  await button(t.sources).click();
  await button('USB').click();
  await expect(button(t.sources)).toHaveText('USB');
  // The static test server serves the app at / only. Reopen from its entry point.
  await page.goto('/');
  await button(t.sources).click();
  await expect(page.getByText(t.recentSources, { exact: true })).toBeVisible();
  await expect(button('USB')).toBeVisible();
  // Measure both tiles in one frame during the sheet's slide animation.
  const positions = await page.getByRole('button', { name: /^(USB|Deezer)$/ }).evaluateAll(tiles =>
    tiles.map(tile => tile.getBoundingClientRect().top));
  expect(positions).toHaveLength(2);
  expect(positions[0]).toBe(positions[1]);
  await button(t.close).click();
  await button(t.play).click();
  await button(t.queue).click();
  await expect(page.getByText(t.upNext, { exact: true })).toBeVisible();
  await button(t.nextTrack).click();
  await expect(page.getByText(t.recentTracks, { exact: true })).toBeVisible();
  await expect(page.getByText(t.earlier, { exact: true })).toBeVisible();
  await expect(page.getByTestId('collection-scroll').getByText('Light through the window').first()).toBeVisible();
});

test('track details, lyrics, queue selection and dated history', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.addInitScript(() => {
    localStorage.setItem('mosaicast.preferences.v1', JSON.stringify({ version: 1, language: 'en', demoStarted: true, mode: 'demo' }));
  });
  const button = name => page.getByRole('button', { name, exact: true });
  await page.goto('/');
  await page.getByRole('button', { name: /Track details/ }).click();
  await button('Shuffle · Off').click();
  await expect(button('Shuffle · On')).toBeVisible();
  await button('Repeat · Off').click();
  await expect(button('Repeat · All')).toBeVisible();
  await button(en.deezerFavorite).click();
  await expect(page.getByText(en.demoSaved)).toBeVisible();
  await button(en.lyrics).click();
  await expect(page.getByText('Sunlight slips across the floor').first()).toBeVisible();
  await page.getByRole('button', { name: /Sunday · Back/ }).click();
  await button(en.queue).click();
  await page.getByRole('button', { name: /The blue hour/ }).click();
  await expect(page.getByRole('button', { name: /Now playing.*The blue hour/i })).toBeVisible();
  await button(en.listenHistory).click();
  await expect(page.getByTestId('screen-frame').filter({ has: button(en.clearListens) }).getByText('The blue hour', { exact: true })).toBeVisible();
  await button(en.clearListens).click();
  await button(en.confirmClearListens).click();
  await expect(page.getByText(en.emptyListens)).toBeVisible();
});
