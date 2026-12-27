import { expect, test, type Page, type Request } from '@playwright/test';
import { openEditor } from './helpers';

// Usage counting (src/lib/usage.ts): on any host but the published one,
// nothing goes to the counting service; on the published host, played here
// by routing https://parfait.adz.pm/ to this build and answering for the
// service, each thing done goes out once. No request reaches the real
// service: every one is answered here.

const STATS = 'https://stats.adz.pm/';

/** Every request to the counting service the page makes. */
function watch(page: Page): Request[] {
  const seen: Request[] = [];
  page.on('request', (r) => {
    if (r.url().startsWith(STATS)) seen.push(r);
  });
  return seen;
}

/** Does what a visitor does: play, add a block and a binding, open the code, copy, download, save. */
async function use(page: Page) {
  const play = page.getByRole('button', { name: '▶ Play' });
  await play.click();
  await expect(page.getByRole('button', { name: '■ Stop' })).toBeVisible();
  await page.getByRole('button', { name: '■ Stop' }).click();
  await page.locator('[role=treeitem]').first().click();
  await page.locator('[data-kind=textinput]').click();
  await page.locator('[data-kind=textinput]').click();
  await page.getByRole('button', { name: 'Export Go' }).click();
  await expect(page.getByTestId('code')).toContainText('package main');
  await page.getByRole('button', { name: 'Copy file' }).click();
  await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible();
  const zip = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download .zip' }).click();
  await zip;
  await page.getByRole('button', { name: 'Close' }).click();
  const file = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save' }).click();
  await file;
}

/**
 * Playwright's browser says it is automated, which the counter respects on
 * its own: this hides it, so a test sees the other gates at work.
 */
async function asPerson(page: Page) {
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'webdriver', { configurable: true, get: () => false });
  });
}

/** The page as hidden (another tab, the window closed). */
async function hide(page: Page) {
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

test('off the published host, the page sends nothing to the counting service', async ({ page }) => {
  // As a person's browser: only the host keeps it silent.
  await asPerson(page);
  const seen = watch(page);
  await page.route(STATS + '**', (route) => route.abort());
  await openEditor(page);
  expect(await page.evaluate(() => navigator.webdriver)).toBe(false);
  await use(page);
  await hide(page);
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await page.waitForTimeout(500);
  expect(seen.map((r) => r.url())).toEqual([]);
});

/** Serves this build as https://parfait.adz.pm/ and answers for the service; returns what it got. */
async function published(page: Page, baseURL: string) {
  const got: { name: string; data: unknown; cache: string | undefined; payload: Record<string, unknown> }[] = [];
  await page.route('https://parfait.adz.pm/**', async (route) => {
    const u = new URL(route.request().url());
    const response = await route.fetch({ url: baseURL + u.pathname });
    await route.fulfill({ response });
  });
  await page.route(STATS + '**', async (route) => {
    const r = route.request();
    if (r.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST' } });
    const body = r.postDataJSON() as { payload: Record<string, unknown> };
    got.push({ name: (body.payload.name as string) ?? 'pageview', data: body.payload.data, cache: r.headers()['x-umami-cache'], payload: body.payload });
    await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, json: { cache: 'cache-token' } });
  });
  await asPerson(page);
  await page.addInitScript(() => {
    if (sessionStorage.getItem('parfait-test-init')) return;
    sessionStorage.setItem('parfait-test-init', '1');
    localStorage.clear();
    localStorage.setItem('parfait.document.v1', JSON.stringify({ doc: { format: 'parfait', version: 5, name: 'Secret plans', screens: [{ id: 's', name: 'S', root: { id: 'r', kind: 'container', children: [{ id: 't', kind: 'text', props: { text: 'my private text' } }] } }] }, target: { type: 'screen', id: 's' } }));
  });
  return got;
}

test('on the published host, the page view and each thing done go out once, with nothing of the design', async ({ page, baseURL }) => {
  const got = await published(page, baseURL!);
  await page.goto('https://parfait.adz.pm/?from=newsletter#section');
  await expect(page.getByTestId('stage')).toBeVisible();
  await use(page);
  await hide(page);
  await expect.poll(() => got.map((g) => g.name)).toContain('leave');
  expect(got.map((g) => [g.name, g.data ?? null])).toEqual([
    ['pageview', null],
    ['play', null],
    ['block-add', { kind: 'textinput' }],
    ['export-open', null],
    ['export-copy', null],
    ['export-download', null],
    ['design-save', null],
    ['leave', { seconds: expect.any(Number) }],
  ]);
  expect(got[0].cache).toBeUndefined();
  expect(got.at(-1)!.cache).toBe('cache-token');
  for (const g of got) {
    expect(g.payload).toMatchObject({ hostname: 'parfait.adz.pm', url: '/', title: 'parfait', referrer: '' });
    const text = JSON.stringify(g.payload);
    for (const secret of ['Secret', 'secret', 'private', 'newsletter', 'section', 'from=']) expect(text).not.toContain(secret);
  }
});

test('on the published host, umami.disabled silences it', async ({ page, baseURL }) => {
  const got = await published(page, baseURL!);
  await page.addInitScript(() => localStorage.setItem('umami.disabled', '1'));
  const seen = watch(page);
  await page.goto('https://parfait.adz.pm/');
  await expect(page.getByTestId('stage')).toBeVisible();
  await use(page);
  await hide(page);
  await page.waitForTimeout(500);
  expect(got).toEqual([]);
  expect(seen).toEqual([]);
});

test('on the published host, a failing service changes nothing', async ({ page, baseURL }) => {
  await published(page, baseURL!);
  await page.route(STATS + '**', (route) => route.abort('failed'));
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('https://parfait.adz.pm/');
  await expect(page.getByTestId('stage')).toBeVisible();
  await use(page);
  await expect(page.getByRole('status')).toContainText('Saved');
  expect(errors).toEqual([]);
});
