import { expect, type Page } from '@playwright/test';
import { test } from './fixtures';

// The fixture starts a fresh origin. Populate only its empty database with synthetic data.
async function seedHistory(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('taskman');
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    try {
      const tx = db.transaction(['tasks', 'ledgerEvents'], 'readwrite');
      const tasks = tx.objectStore('tasks');
      const events = tx.objectStore('ledgerEvents');
      const finished = new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
      });
      const dates = Array.from({ length: 10 }, (_, index) => {
        const day = new Date();
        day.setDate(day.getDate() - (10 - index));
        day.setHours(12, 0, 0, 0);
        return day.toISOString();
      });
      for (let i = 1; i <= 5000; i++) {
        const id = String(i).padStart(5, '0');
        tasks.add({
          id, title: 'Стенд ' + id, sortOrder: i, bucket: 'today', rarity: 'common',
          periodicity: 'daily', createdAt: dates[0], updatedAt: dates[0]
        });
        dates.forEach((createdAt, day) => events.add({
          id: id + '-' + day, taskId: id, createdAt, kind: 'task', deltaXp: 1, note: 'TASK_DONE'
        }));
      }
      const taskCount = tasks.count();
      const eventCount = events.count();
      await finished;
      return [taskCount.result, eventCount.result];
    } finally {
      db.close();
    }
  });
}

test('loads 5000 daily tasks and 50000 events, then finds the last task', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/');
  await expect(page.getByRole('button', { name: '+ Задача', exact: true })).toBeVisible();
  expect(await seedHistory(page)).toEqual([5000, 50000]);
  await page.reload();
  const titles = page.locator('.tm-task-title-trigger .tm-task-title');
  await expect(titles.first()).toHaveText('Стенд 05000', { timeout: 60_000 });
  const readyMs = await page.evaluate(() => Math.round(performance.now()));
  const initialCards = await titles.count();
  const started = await page.evaluate(() => performance.now());
  await page.locator('#task-search-inline').fill('Стенд 00001');
  await expect(titles).toHaveText(['Стенд 00001'], { timeout: 20_000 });
  const searchMs = await page.evaluate(start => Math.round(performance.now() - start), started);
  console.info('TaskMan 5000/50000', { readyMs, initialCards, searchMs });
  expect(initialCards).toBe(50);
  await page.locator('#task-search-inline').clear();
  await page.getByRole('button', { name: /Показать ещё 50 · 50 из 5000/ }).click();
  await expect(titles).toHaveCount(100);
  await expect(titles.last()).toHaveText('Стенд 04901');
  await expect(page.getByRole('button', { name: /Сделано ранее · 50000/ })).toBeVisible();
});
