import { test as base } from '@playwright/test';
import { preview } from 'vite';

export const test = base.extend({
  baseURL: async ({}, use) => {
    const server = await preview({
      configFile: false,
      logLevel: 'error',
      preview: { host: '127.0.0.1', port: 0 }
    });
    try {
      const url = server.resolvedUrls?.local[0];
      if (!url) throw new Error('The production preview has no local address');
      await use(url);
    } finally {
      await server.close();
    }
  }
});
