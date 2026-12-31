import {expect, test} from '@playwright/test';

// The home page does not load jQuery. The search box must work without it
// and must not throw on page load.
test('search box works on the home page without jQuery', async ({page}) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(String(err)));
  await page.route('**/search/?query=*',
      (route) => route.fulfill({contentType: 'application/json',
        body: JSON.stringify({pad: 'pad:found-pad'})}));
  await page.goto('http://localhost:9001/');

  await page.locator('#searchInput').fill('found');
  await page.locator('#searchInput').press('Space');
  const link = page.locator('#searchResults a');
  await expect(link).toHaveCount(1);
  await expect(link).toHaveText('found-pad');
  expect(await link.getAttribute('href')).toBe('/p/found-pad');
  expect(errors).toEqual([]);
});
