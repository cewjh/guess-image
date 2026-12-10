import { defineConfig } from 'cf/config';

export default defineConfig({
  worker: {
    name: 'guess-image',
    compatibilityDate: '2026-12-08',
    assets: {
      notFoundHandling: 'single-page-application',
    },
  },
});
