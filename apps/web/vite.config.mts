/// <reference types='vitest' />
import angular from '@analogjs/vite-plugin-angular';
import path from 'node:path';
import { defineConfig } from 'vite';
import { configDefaults } from 'vitest/config';

const INTEGRATION_TESTS = ['src/**/__tests__/integration/**/*.spec.ts'];
/** 要连 PostgreSQL，由 `test-sql` 目标单独跑（vitest.postgres.config.mts）。 */
const POSTGRES_TESTS = ['src/**/__tests__/postgres/**/*.spec.ts'];

export default defineConfig(({ mode }) => ({
  resolve: {
    tsconfigPaths: true
  },
  root: import.meta.dirname,
  cacheDir: '../../node_modules/.vite/aiao-model-design-web',
  plugins: [angular({ tsconfig: path.join(import.meta.dirname, 'tsconfig.spec.json') })],
  test: {
    name: 'aiao-model-design-web',
    server: {
      deps: {
        // @visactor/vtable-editors 的 ESM 入口（es/index.js）用无扩展名相对导入，Node 原生加载必挂；
        // 它由 npm 版 @aiao/rx-model 引入，所以从 @aiao/rx-model(-angular) 起整条链都交给 Vite 转换。
        inline: [/@antv\/x6/, /@aiao\/rx-model/, /@visactor\/vtable-editors/]
      }
    },
    watch: false,
    globals: true,
    passWithNoTests: true,
    pool: 'forks',
    maxWorkers: 2,
    execArgv: ['--no-experimental-webstorage'],
    isolate: true,
    testTimeout: 10000,
    hookTimeout: 10000,
    reporters: ['default', 'junit'],
    outputFile: { junit: '../../coverage/apps/web/junit.xml' },
    coverage: {
      enabled: true,
      reportsDirectory: '../../coverage/apps/web',
      provider: 'v8' as const,
      reporter: ['text-summary', 'json-summary', 'lcovonly'],
      include: ['src/**/*.ts'],
      exclude: [
        '**/index.ts',
        '**/public-api.ts',
        '**/dist/**',
        '**/*.spec.ts',
        '**/test-setup.ts',
        '**/__tests__/**',
        // 脚本化智能体只进 build-agent-fixture 构建，由浏览器用例覆盖
        'src/e2e-fixture/**'
      ]
    },
    projects: [
      {
        extends: true,
        test: {
          name: 'rx-model-designer',
          environment: 'happy-dom',
          include: ['src/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}'],
          exclude: [...configDefaults.exclude, ...INTEGRATION_TESTS, ...POSTGRES_TESTS],
          setupFiles: ['src/app/model-designer/__tests__/test-setup.ts']
        }
      },
      {
        extends: true,
        test: {
          name: 'rx-model-designer-integration',
          environment: 'node',
          include: INTEGRATION_TESTS
        }
      }
    ]
  },
  define: { 'import.meta.vitest': mode !== 'production' }
}));
