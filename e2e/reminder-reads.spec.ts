import { expect } from '@playwright/test';
import { test } from './fixtures';

test.use({ timezoneId: 'UTC' });

test('minute ticks reuse reminder counts and a task change in another tab invalidates them', async ({ page, context }) => {
  await page.clock.install({ time: new Date('2026-06-17T11:00:00Z') });
  await page.addInitScript(() => {
    // Isolate the reminder timer from the separate app badge, and never request OS permission.
    Object.defineProperty(navigator, 'setAppBadge', { value: undefined });
    Object.defineProperty(window, 'Notification', { value: class { static permission = 'granted'; } });
    const counts = { ticks: 0, history: 0 };
    Object.assign(window, { reminderReads: counts });
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function(key) {
      if (this.name === 'appMeta' && key === 'reminderSettings') counts.ticks++;
      return get.call(this, key);
    };
    // Opening a database also inspects the schema. Count actual reads, not transactions.
    for (const proto of [IDBObjectStore.prototype, IDBIndex.prototype]) {
      for (const method of ['getAll', 'openCursor'] as const) {
        const read = proto[method];
        Object.defineProperty(proto, method, { value: function(...args: unknown[]) {
          const store = this.objectStore ?? this;
          if (store.name === 'ledgerEvents' && !store.transaction.objectStoreNames.contains('localSnapshots')) {
            counts.history++;
          }
          return Reflect.apply(read, this, args);
        } });
      }
    }
  });
  // Stay on the manual so the task screen itself does not need the ledger.
  await page.goto('/#/manual');
  await expect(page.locator('.tm-app')).toHaveClass(/tm-theme-classic/);
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('taskman');
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    const tx = db.transaction(['tasks', 'ledgerEvents', 'appMeta'], 'readwrite');
    const before = new Date(Date.now() - 3600000).toISOString();
    tx.objectStore('tasks').add({
      id: 'checked', title: 'Проверено', deadline: before, createdAt: before, updatedAt: before,
      periodicity: 'one-time', bucket: 'today', rarity: 'common'
    });
    tx.objectStore('ledgerEvents').add({
      id: 'done', kind: 'task', taskId: 'checked', deltaXp: 1, note: 'TASK_DONE', createdAt: before
    });
    tx.objectStore('appMeta').put({
      key: 'reminderSettings', value: { overdueReminderEnabled: true }, updatedAt: before
    });
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
    db.close();
  });
  await page.reload();
  const reads = () => page.evaluate(() =>
    (window as Window & { reminderReads: { ticks: number; history: number } }).reminderReads);
  await expect.poll(reads).toEqual({ ticks: 1, history: 1 });
  for (let tick = 2; tick <= 4; tick++) {
    await page.clock.fastForward(60_000);
    await expect.poll(reads).toEqual({ ticks: tick, history: 1 });
  }

  const other = await context.newPage();
  await other.goto('/');
  await other.getByRole('button', { name: '+ Задача', exact: true }).click();
  const editor = other.getByRole('dialog', { name: 'Новая задача' });
  await editor.getByLabel('Название', { exact: true }).fill('Другая вкладка');
  await editor.getByRole('button', { name: 'Создать' }).click();
  await expect(editor).toHaveCount(0);
  await page.bringToFront();
  await page.clock.fastForward(60_000);
  await expect.poll(reads).toEqual({ ticks: 5, history: 2 });
});
