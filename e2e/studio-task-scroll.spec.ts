import { expect, type CDPSession, type Locator, type Page } from '@playwright/test';
import { test } from './fixtures';
import { openStudio, tapStudioControl } from './studio';

test.use({
  hasTouch: true,
  viewport: { width: 390, height: 844 },
  timezoneId: 'Europe/Moscow',
  launchOptions: { args: ['--enable-unsafe-swiftshader'] }
});

async function openLongList(page: Page) {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  for (let i = 1; i <= 8; i++) {
    await page.clock.setFixedTime(new Date(`2026-12-15T12:0${i}:00+03:00`));
    await page.getByRole('button', { name: '+ Задача', exact: true }).click();
    const editor = page.getByRole('dialog', { name: 'Новая задача' });
    await editor.getByLabel('Название', { exact: true }).fill(`Карточка ${i}`);
    await editor.getByLabel('Очередь', { exact: true }).selectOption('today');
    await editor.getByRole('button', { name: 'Создать' }).click();
    await expect(editor).toHaveCount(0);
  }
  await openStudio(page);
}

async function center(control: Locator) {
  await expect(control).toBeInViewport();
  const box = await control.boundingBox();
  if (!box) throw new Error('Missing Studio control');
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function beginSwipe(session: CDPSession, { x, y }: { x: number; y: number }, deltaY: number) {
  await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  for (let i = 1; i <= 12; i++) {
    await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + deltaY * i / 12 }] });
  }
}

async function swipe(session: CDPSession, start: { x: number; y: number }, deltaY: number) {
  await beginSwipe(session, start, deltaY);
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

async function studioPosition(page: Page) {
  return page.locator('.tm-studio-scroll').evaluate(async viewport => {
    // Wheel events can complete before the compositor applies their scroll.
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return {
      documentY: window.scrollY,
      viewportY: viewport.scrollTop,
      canvasY: viewport.querySelector('canvas')!.getBoundingClientRect().top
    };
  });
}

test('one-finger swipes stay inside the task list, keep taps safe and copy the whole day', async ({ context, page }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await openLongList(page);
  const range = page.locator('.tm-studio-pagination-copy').first();
  await expect(range).toHaveText('1–3 из 8');
  const initial = await studioPosition(page);
  const session = await context.newCDPSession(page);
  const check = await center(page.locator('[data-studio-completion]').last());
  await swipe(session, check, -450);
  await expect(range).toHaveText('6–8 из 8');
  await expect(page.locator('.tm-studio-task-title', { hasText: 'Карточка 1' })).toBeInViewport();
  expect(await studioPosition(page)).toEqual(initial);
  await swipe(session, check, -120);
  await expect(range).toHaveText('6–8 из 8');
  expect(await studioPosition(page)).toEqual(initial);
  await expect(page.locator('[data-studio-completion-receipt]')).toHaveCount(0);
  await tapStudioControl(page, page.locator('[data-studio-task-menu]').last());
  await expect(page.getByRole('menuitem', { name: 'Записать на дату' })).toBeVisible();
  await page.keyboard.press('Escape');
  const firstRow = await center(page.locator('.tm-studio-task-title', { hasText: 'Карточка 3' }));
  await swipe(session, firstRow, 260);
  await expect(page.locator('.tm-studio-task-title', { hasText: 'Карточка 6' })).toBeInViewport();
  await swipe(session, firstRow, 260);
  await expect(range).toHaveText('1–3 из 8');
  expect(await studioPosition(page)).toEqual(initial);
  await tapStudioControl(page, page.locator('.tm-studio-filter-icon'));
  await expect(page.getByRole('group', { name: 'Задачи для копирования' })
    .getByRole('button', { name: 'Сегодня' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Скопировать', exact: true }).tap();
  await expect(page.getByText('Скопировано 8 задач')).toBeVisible();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('8. Карточка 1');
  await page.keyboard.press('Escape');
  await swipe(session, await center(page.locator('.tm-studio-title')), -180);
  await expect.poll(async () => (await studioPosition(page)).viewportY).toBeGreaterThan(initial.viewportY);
  await expect(range).toHaveText('1–3 из 8');
});

test('a paused touch swipe stays between rows until the finger lifts', async ({ context, page }) => {
  await openLongList(page);
  const range = page.locator('.tm-studio-pagination-copy').first();
  await expect(range).toHaveText('1–3 из 8');
  const initial = await studioPosition(page);
  const list = page.locator('.tm-studio-task-scroll');
  const offset = () => list.evaluate(el => el.scrollTop);
  const step = await list.evaluate(el => (el.scrollHeight - el.clientHeight) / (8 - 3));
  const session = await context.newCDPSession(page);
  const grip = await center(page.locator('.tm-studio-task-title', { hasText: 'Карточка 6' }));
  await beginSwipe(session, grip, -1.5 * step);
  await expect(range).toHaveText('2–5 из 8');
  expect(await studioPosition(page)).toEqual(initial);
  const paused = await offset();
  expect(paused).toBeGreaterThan(step);
  expect(paused).toBeLessThanOrEqual(1.5 * step);

  // Hold beyond the old 120 ms idle timer, then continue the same gesture.
  await page.waitForTimeout(450);
  expect(await offset()).toBe(paused);
  await session.send('Input.dispatchTouchEvent', {
    type: 'touchMove', touchPoints: [{ x: grip.x, y: grip.y - 1.95 * step }]
  });
  await expect.poll(offset).toBeGreaterThan(1.5 * step);
  // Lift at rest so native momentum cannot push the list into the next row.
  await page.waitForTimeout(450);
  expect(Math.abs(await offset() - paused - 0.45 * step)).toBeLessThan(2);
  expect(await studioPosition(page)).toEqual(initial);
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect.poll(offset).toBe(2 * step);
  await expect(range).toHaveText('3–5 из 8');
  expect(await studioPosition(page)).toEqual(initial);
});

test('a card follows fractional drag within one visible range and its menu moves with it', async ({ page }) => {
  await openLongList(page);
  const range = page.locator('.tm-studio-pagination-copy').first();
  await expect(range).toHaveText('1–3 из 8');
  const title = page.locator('.tm-studio-task-title', { hasText: 'Карточка 7' });
  const start = await center(title);
  const first = await center(page.locator('.tm-studio-task-title', { hasText: 'Карточка 8' }));
  const step = start.y - first.y;
  const firstMenu = await center(page.locator('[data-studio-task-menu][aria-label*="Карточка 8"]'));
  const actualShift = () => title.evaluate((element, origin) => {
    const rect = element.getBoundingClientRect();
    return origin - rect.top - rect.height / 2;
  }, start.y);

  // Hold the mouse down so automatic alignment cannot hide a stale transform.
  // Both positions keep the same four cards mounted and the middle card full size.
  const grip = await center(page.locator('.tm-studio-task-title', { hasText: 'Карточка 6' }));
  await page.mouse.move(grip.x, grip.y);
  await page.mouse.down();
  for (const fraction of [0.58, 0.88]) {
    const distance = Math.round(step * fraction);
    await page.mouse.move(grip.x, grip.y - distance);
    await expect.poll(async () => Math.abs(await actualShift() - distance)).toBeLessThan(2);
    await expect(range).toHaveText('1–4 из 8');
  }
  await page.mouse.up();
  await expect(range).toHaveText('2–4 из 8');
  await expect.poll(async () => Math.abs(await actualShift() - step)).toBeLessThan(2);
  await page.mouse.click(firstMenu.x, firstMenu.y);
  await expect(page.getByRole('menu', { name: 'Действия для Карточка 7', exact: true })).toBeVisible();
});

test('wheel, vertical mouse drag and keyboard scroll the list independently of the Studio screen', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await openLongList(page);
  const range = page.locator('.tm-studio-pagination-copy').first();
  await expect(range).toHaveText('1–4 из 8');
  const initial = await studioPosition(page);
  const firstRow = await center(page.locator('.tm-studio-task-title', { hasText: 'Карточка 8' }));
  await page.mouse.move(firstRow.x, firstRow.y);
  await page.mouse.wheel(0, 1000);
  await expect(range).toHaveText('5–8 из 8');
  expect(await studioPosition(page)).toEqual(initial);
  await page.mouse.wheel(0, 250);
  expect(await studioPosition(page)).toEqual(initial);
  const row = await center(page.locator('.tm-studio-task-title', { hasText: 'Карточка 4' }));
  await page.mouse.move(row.x, row.y);
  await page.mouse.down();
  await page.mouse.move(row.x, row.y + 180, { steps: 8 });
  await page.mouse.up();
  await expect(page.locator('.tm-studio-task-title', { hasText: 'Карточка 5' })).toBeInViewport();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await studioPosition(page)).toEqual(initial);
  await page.mouse.wheel(0, -1000);
  await expect(range).toHaveText('1–4 из 8');
  await expect(page.locator('.tm-studio-task-title', { hasText: 'Карточка 8' })).toBeInViewport();
  const list = page.getByRole('region', { name: 'Прокрутка списка задач' });
  await list.press('End');
  await expect(range).toHaveText('5–8 из 8');
  await list.press('ArrowDown');
  expect(await studioPosition(page)).toEqual(initial);
  await list.press('Home');
  await list.press('ArrowDown');
  await expect(range).toHaveText('2–5 из 8');
  expect(await studioPosition(page)).toEqual(initial);

  // The progress panel is outside the task bay. On a short screen the user
  // must still be able to reach the lower controls without shifting the list.
  await page.mouse.move(1100, 430);
  await page.mouse.wheel(0, 1000);
  await expect.poll(async () => (await studioPosition(page)).viewportY).toBeGreaterThan(initial.viewportY);
  await expect(range).toHaveText('2–5 из 8');
  const lowered = await studioPosition(page);
  const secondRow = await center(page.locator('.tm-studio-task-title', { hasText: 'Карточка 6' }));
  await page.mouse.move(secondRow.x, secondRow.y);
  await page.mouse.wheel(0, -1000);
  await expect(range).toHaveText('1–4 из 8');
  await page.mouse.wheel(0, -250);
  expect(await studioPosition(page)).toEqual(lowered);
});
