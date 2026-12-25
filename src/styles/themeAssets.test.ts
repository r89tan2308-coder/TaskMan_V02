import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadThemeAssets } from './themeAssets';

vi.mock('./handdrawn.css?inline', () => ({ default: '.tm-theme-handwritten {}' }));
vi.mock('./hud-theme.css?inline', () => ({ default: '.tm-theme-hud {}' }));

function mockHead(online: boolean) {
  const base = { dataset: {}, tag: 'style', textContent: 'base', href: '' };
  const nodes = [base];
  vi.stubGlobal('navigator', { onLine: online });
  vi.stubGlobal('document', {
    createElement: (tag: string) => ({ dataset: {}, tag }),
    head: {
      querySelector: (selector: string) => {
        if (selector.startsWith('style,')) return nodes[0];
        return nodes.find(node => Object.entries(node.dataset).some(([key, value]) =>
          selector === `${node.tag}[data-${key}="${value}"]`));
      },
      append: (node: typeof base) => nodes.push(node),
      insertBefore: (node: typeof base, target: typeof base) => nodes.splice(nodes.indexOf(target), 0, node)
    }
  });
  return nodes;
}

describe('theme assets', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('does not request optional fonts for the default theme', async () => {
    const nodes = mockHead(true);
    await loadThemeAssets('classic');
    expect(nodes).toHaveLength(1);
  });

  it('installs the selected sheets once and preserves their cascade before the base theme', async () => {
    const nodes = mockHead(true);
    await loadThemeAssets('handwritten');
    await loadThemeAssets('hud');
    await loadThemeAssets('handwritten');
    expect(nodes.filter(node => node.tag === 'style').map(node => node.textContent))
      .toEqual(['.tm-theme-hud {}', '.tm-theme-handwritten {}', 'base']);
    const fonts = nodes.filter(node => node.tag === 'link');
    expect(fonts).toHaveLength(1);
    expect(fonts[0].href).toContain('Caveat');
  });

  it('uses system fonts offline, while keeping the full handwritten theme', async () => {
    const nodes = mockHead(false);
    await loadThemeAssets('vault');
    await loadThemeAssets('handwritten');
    expect(nodes.map(node => node.textContent)).toEqual(['.tm-theme-handwritten {}', 'base']);
  });
});
