import {expect, test} from '@playwright/test';
import fs from 'fs';
import path from 'path';

// The search box loads /static/js/jquery.js, which current cores no longer
// serve (older cores did). Serve core's vendored jQuery at that URL so the
// search UI runs, and stub /search so the result is a hostile pad name.
const jquery = fs.readFileSync(path.join(
    path.dirname(require.resolve('ep_etherpad-lite/package.json')),
    'static/js/vendors/jquery.ts'), 'utf8');

const hostilePad = "x'onmouseover='window.__xss=1";

test.beforeEach(async ({page}) => {
  await page.route('**/static/js/jquery.js',
      (route) => route.fulfill({contentType: 'application/javascript', body: jquery}));
  await page.route('**/search/?query=*',
      (route) => route.fulfill({contentType: 'application/json',
        body: JSON.stringify({pad: `pad:${hostilePad}`})}));
  await page.goto('http://localhost:9001/');
});

test.describe('ep_search results', () => {
  test('pad names cannot inject attributes into the result link', async ({page}) => {
    await page.locator('#searchInput').fill('anything');
    await page.locator('#searchInput').press('Space');
    const link = page.locator('#searchResults a');
    await expect(link).toHaveCount(1);
    await expect(link).toHaveText(hostilePad);
    expect(await link.evaluate((a) => a.getAttributeNames())).toEqual(['href']);
    expect(await link.getAttribute('href')).toBe(`/p/${encodeURIComponent(hostilePad)}`);
    await link.dispatchEvent('mouseover');
    expect(await page.evaluate(() => (window as any).__xss)).toBeUndefined();
  });
});
