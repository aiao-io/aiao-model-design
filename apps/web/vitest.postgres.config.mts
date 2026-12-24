import { defineConfig } from 'vitest/config';

/** `test-sql` 目标：要连 PostgreSQL 的用例。文件名不叫 vitest.config，免得 Nx 把它推断成默认的 test 目标。 */
export default defineConfig({
  root: import.meta.dirname,
  cacheDir: '../../node_modules/.vite/aiao-model-design-web-postgres',
  test: {
    name: 'rx-model-designer-postgres',
    environment: 'node',
    include: ['src/**/__tests__/postgres/**/*.spec.ts'],
    watch: false,
    testTimeout: 60_000
  }
});
