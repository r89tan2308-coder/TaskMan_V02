import { expect } from '@playwright/test';
import { test } from './fixtures';

test.use({
  timezoneId: 'Europe/Moscow', isMobile: true, hasTouch: true,
  viewport: { width: 360, height: 740 }
});

test('weekly review compares matching weekdays, shows past weeks and works offline', async ({ page, context }) => {
  await page.clock.setFixedTime(new Date('2026-05-06T12:00:00+03:00'));
  await page.goto('/');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const create = async (title: string) => {
    await button('+ Задача').tap();
    const editor = page.getByRole('dialog', { name: 'Новая задача' });
    await editor.getByLabel('Название', { exact: true }).fill(title);
    await editor.getByRole('button', { name: 'Создать', exact: true }).tap();
    await expect(editor).toHaveCount(0);
  };

  // The previous Thursday belongs to the full past week, not to its Mon–Wed comparison.
  await create('Подвести итоги');
  await button('Ещё действия: Подвести итоги').tap();
  await page.getByRole('menuitem', { name: 'Записать на дату' }).tap();
  const log = page.getByRole('dialog', { name: 'Записать на дату' });
  await log.getByLabel('Дата и время').fill('2026-04-30T12:00');
  await log.getByRole('button', { name: 'Записать', exact: true }).tap();
  await expect(log).toHaveCount(0);
  await create('Согласовать тему');
  await button('Ещё действия: Согласовать тему').tap();
  await page.getByRole('menuitem', { name: 'Пропустить', exact: true }).tap();
  await expect(button('Сделать: Согласовать тему')).toHaveCount(0);
  await create('Провести встречу');
  await button('Сделать: Провести встречу').tap();
  await expect(page.getByRole('button', { name: /Сделано сегодня · 1/ })).toBeVisible();

  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await context.setOffline(true);
  expect((await page.reload())?.fromServiceWorker()).toBe(true);
  await page.locator('[data-nav-tab="progress"]').tap();
  await page.locator('[data-progress-tab="analytics"]').tap();
  const review = page.getByRole('region', { name: 'Еженедельный обзор' });
  const values = review.locator('dd strong');
  await expect(values).toHaveText(['1', '1', '1', '5']);
  await expect(review.locator('dd').first()).toContainText('+1');
  await expect(button('Следующая неделя')).toBeDisabled();
  await review.locator('summary').tap();
  const days = review.locator('tbody tr');
  await expect(days).toHaveCount(3);
  await expect(days.last().locator('time')).toHaveAttribute('datetime', '2026-05-06');
  await expect(days.last().locator('td')).toHaveText(['1', '1', '5']);
  await button('Предыдущая неделя').tap();
  await expect(days).toHaveCount(7);
  await expect(values).toHaveText(['1', '1', '0', '5']);
  await expect(days.first().locator('time')).toHaveAttribute('datetime', '2026-04-27');
  await expect(days.last().locator('time')).toHaveAttribute('datetime', '2026-05-03');
  expect(await review.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await button('Предыдущая неделя').tap();
  await expect(values).toHaveText(['0', '0', '0', '0']);
  await button('Следующая неделя').tap();
  await expect(values).toHaveText(['1', '1', '0', '5']);
  await button('К текущей неделе').tap();
  await expect(days).toHaveCount(3);
  await expect(values).toHaveText(['1', '1', '1', '5']);

  await button('Запланировать задачу на следующую неделю').tap();
  const editor = page.getByRole('dialog', { name: 'Новая задача' });
  await expect(editor.getByLabel('Очередь', { exact: true })).toHaveValue('next');
  const deadline = editor.getByLabel('Срок', { exact: true });
  await expect(deadline).toHaveValue('2026-05-11T18:00');
  await deadline.fill('2026-05-13T16:45');
  await editor.getByLabel('Название', { exact: true }).fill('Закончить черновик');
  await editor.getByRole('button', { name: 'Создать', exact: true }).tap();
  await expect(editor).toHaveCount(0);
  const plan = review.getByRole('list', { name: 'Сроки следующей недели' });
  await expect(plan).toContainText('Закончить черновик');
  await expect(plan.locator('time')).toHaveAttribute('datetime', '2026-05-13T13:45:00.000Z');
  await expect(values).toHaveText(['1', '1', '1', '5']);
  await page.reload();
  await expect(plan).toContainText('Закончить черновик');
});

test('next-week deadlines load seven rows at a time for recurring tasks', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-05-06T12:00:00+03:00'));
  await page.goto('/#/manual');
  await expect(page.locator('.tm-app')).toHaveClass(/tm-theme-classic/);
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('taskman');
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    const tx = db.transaction('tasks', 'readwrite');
    const now = new Date().toISOString();
    for (let index = 0; index < 500; index++) {
      tx.objectStore('tasks').add({
        id: String(index), title: 'Задача ' + index, createdAt: now, updatedAt: now,
        deadline: now, periodicity: 'daily', bucket: 'next', rarity: 'common'
      });
    }
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
    db.close();
  });
  await page.locator('[data-nav-tab="progress"]').tap();
  const rows = page.getByRole('list', { name: 'Сроки следующей недели' }).getByRole('listitem');
  await expect(rows).toHaveCount(7);
  await page.getByRole('button', { name: /Показать ещё · 7 \/ 3\s?500/ }).tap();
  await expect(rows).toHaveCount(14);
});
