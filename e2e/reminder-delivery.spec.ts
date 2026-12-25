import { expect, type BrowserContext, type Page } from '@playwright/test';
import { test } from './fixtures';

test.use({ timezoneId: 'UTC' });

type Probe = {
  delivery: { checks: number; attempts: number; tags: string[]; release?: () => void };
};

// Intercept both notification APIs. No OS permission is requested, and nothing
// is sent to the user's notification center.
async function observeDelivery(context: BrowserContext, failInstall: boolean) {
  await context.addInitScript(fail => {
    const probe: Probe['delivery'] = { checks: 0, attempts: 0, tags: [] };
    Object.assign(window, { delivery: probe });
    Object.defineProperty(window, 'Notification', { value: class {
      static permission = 'granted';
      constructor() {
        probe.attempts++;
        throw new TypeError('Page notifications unavailable on this device');
      }
    } });
    if (fail) {
      const container = navigator.serviceWorker;
      const register = container.register.bind(container);
      container.register = () => {
        container.register = register;
        return Promise.reject(new TypeError('Test installation failure'));
      };
    }
    ServiceWorkerRegistration.prototype.showNotification = async (_, options) => {
      probe.tags.push(options?.tag ?? '');
      if (!fail) await new Promise<void>(resolve => { probe.release = resolve; });
    };
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function(key) {
      if (this.name === 'appMeta' && key === 'reminderSettings') probe.checks++;
      return get.call(this, key);
    };
  }, failInstall);
}

async function enableEveningReminder(page: Page) {
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('taskman');
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    const tx = db.transaction('appMeta', 'readwrite');
    tx.objectStore('appMeta').put({
      key: 'reminderSettings', updatedAt: new Date().toISOString(),
      value: { eveningReviewEnabled: true, eveningReviewTime: '20:00' }
    });
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
    db.close();
  });
}

const read = (page: Page) => page.evaluate(() => {
  const { checks, attempts, tags } = (window as Window & Probe).delivery;
  return { checks, attempts, tags };
});

test('two tabs dispatch one evening reminder while its acknowledgement is pending', async ({ context, page }) => {
  await page.clock.install({ time: new Date('2026-06-17T19:59:00Z') });
  await observeDelivery(context, false);
  const other = await context.newPage();
  const tabs = [page, other];
  await Promise.all(tabs.map(async tab => {
    await tab.goto('/#/manual');
    await tab.evaluate(async () => { await navigator.serviceWorker.ready; });
    await expect.poll(async () => (await read(tab)).checks).toBe(1);
  }));
  await enableEveningReminder(page);
  await page.clock.fastForward(60_000);
  // Each tab has run the initial check, the due check and the transaction
  // rechecking eligibility. Keep the first delivery pending until both finish.
  for (const tab of tabs) await expect.poll(async () => (await read(tab)).checks).toBeGreaterThanOrEqual(3);
  const deliveries = async () => (await Promise.all(tabs.map(read))).flatMap(probe => probe.tags);
  await expect.poll(deliveries).toEqual(['taskman-eveningReview']);
  for (const tab of tabs) await tab.evaluate(() => (window as Window & Probe).delivery.release?.());
  await page.clock.fastForward(60_000);
  for (const tab of tabs) await expect.poll(async () => (await read(tab)).checks).toBeGreaterThanOrEqual(4);
  expect(await deliveries()).toEqual(['taskman-eveningReview']);
});

test('failed installation cannot queue a burst of stale reminders after recovery', async ({ context, page }) => {
  await page.clock.install({ time: new Date('2026-06-17T19:59:00Z') });
  await observeDelivery(context, true);
  await page.goto('/#/settings');
  await expect(page.getByText(/Офлайн-режим пока недоступен/)).toBeVisible();
  await enableEveningReminder(page);
  for (const tick of [1, 2, 3]) {
    await page.clock.fastForward(60_000);
    await expect.poll(async () => (await read(page)).attempts).toBe(tick);
  }
  await page.getByRole('button', { name: 'Проверить обновление' }).click();
  await expect(page.getByText('TaskMan готов к работе без сети.')).toBeVisible();
  expect((await read(page)).tags).toEqual([]);
  await page.clock.fastForward(60_000);
  await expect.poll(async () => (await read(page)).tags).toEqual(['taskman-eveningReview']);
  await page.clock.fastForward(60_000);
  expect((await read(page)).tags).toEqual(['taskman-eveningReview']);
});
