import { fileURLToPath } from 'node:url';
import { expect } from '@playwright/test';
import { test } from './fixtures';

test.use({ timezoneId: 'Europe/Moscow' });

test('copies the full selected list across the Today screen and its search results', async ({ context, page }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.clock.setFixedTime(new Date('2026-12-11T12:00:00+03:00'));
  await page.goto('/');
  for (const [index, bucket] of ['today', 'today', 'today', 'today', 'inbox'].entries()) {
    await page.clock.setFixedTime(new Date(`2026-12-11T12:0${index}:00+03:00`));
    await page.getByRole('button', { name: '+ Задача', exact: true }).click();
    const editor = page.getByRole('dialog', { name: 'Новая задача' });
    await editor.getByLabel('Название', { exact: true }).fill(`Макет ${index + 1}`);
    await editor.getByLabel('Очередь', { exact: true }).selectOption(bucket);
    await editor.getByRole('button', { name: 'Создать' }).click();
    await expect(editor).toHaveCount(0);
  }
  await page.locator('#task-search-inline').fill('другой запрос');

  const scope = page.getByRole('group', { name: 'Задачи для копирования' });
  const copy = page.getByRole('button', { name: 'Скопировать', exact: true });
  const lines = async () => (await page.evaluate(() => navigator.clipboard.readText())).split(/\r?\n/);
  await expect(scope.getByRole('button', { name: 'Сегодня' })).toHaveAttribute('aria-pressed', 'true');
  await copy.click();
  await expect(page.getByText('Скопированы 4 задачи')).toBeVisible();
  await expect.poll(lines).toEqual([
    expect.stringContaining('План на 11 декабря 2026'), '1. Макет 4', '2. Макет 3', '3. Макет 2', '4. Макет 1'
  ]);

  await scope.getByRole('button', { name: 'Все без даты' }).click();
  await copy.click();
  await expect(page.getByText('Скопировано 5 задач')).toBeVisible();
  await expect.poll(lines).toEqual([
    'Задачи без даты для мотивационного видео', '1. Макет 5', '2. Макет 4', '3. Макет 3', '4. Макет 2', '5. Макет 1'
  ]);

  await scope.getByRole('button', { name: 'Завтра' }).click();
  await copy.click();
  await expect.poll(lines).toEqual([expect.stringContaining('План на 12 декабря 2026'), 'Задач нет.']);
});

test('offers selectable plan text when the browser denies clipboard access', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: async () => { throw new DOMException('Denied', 'NotAllowedError'); } }
  }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Скопировать', exact: true }).click();
  const manual = page.getByRole('textbox', { name: 'Скопируйте выделенный текст вручную.' });
  await expect(manual).toBeFocused();
  expect(await manual.evaluate((el: HTMLTextAreaElement) => el.value.slice(el.selectionStart, el.selectionEnd)))
    .toMatch(/^План на .+\nЗадач нет\.$/);
});

test('opens a local file in the player, reports an unreadable video and permits reopening it', async ({ page }) => {
  await page.goto('/');
  const open = page.getByRole('button', { name: 'Открыть видео' });
  for (let attempt = 0; attempt < 2; attempt++) {
    const chooser = page.waitForEvent('filechooser');
    await open.click();
    await (await chooser).setFiles({ name: 'sample.mp4', mimeType: 'video/mp4', buffer: Buffer.from('invalid') });
    const dialog = page.getByRole('dialog', { name: 'sample.mp4' });
    await expect(dialog.locator('video[controls]')).toHaveAttribute('src', /^blob:/);
    await expect(dialog.getByRole('alert')).toContainText('Не удалось воспроизвести файл');
    await dialog.getByRole('button', { name: 'Закрыть' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(open).toBeFocused();
  }
});

test('plays a local video offline on a narrow screen', async ({ page, context }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/');
  const open = page.getByRole('button', { name: 'Открыть видео' });
  await expect(open).toBeVisible();
  await context.setOffline(true);
  const chooser = page.waitForEvent('filechooser');
  await open.click();
  // Four generated color frames, playable without proprietary codecs.
  await (await chooser).setFiles(fileURLToPath(new URL('./fixtures/short-video.webm', import.meta.url)));
  const dialog = page.getByRole('dialog', { name: 'short-video.webm' });
  await expect(page.locator('.tm-task-details-overlay')).toHaveCSS('position', 'fixed');
  const video = dialog.locator('video');
  await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.videoWidth)).toBe(64);
  await video.evaluate((el: HTMLVideoElement) => el.play());
  await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.currentTime)).toBeGreaterThan(0);
  await expect(video).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});
