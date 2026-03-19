import { defineConfig } from 'vitest/config';

// Tests use a separate database (TEST_DATABASE_URL) that is wiped before each run.
export default defineConfig({
  test: {
    env: {
      NODE_ENV: 'test',
      UPLOAD_DIR: '/tmp/vision-club-test-uploads',
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/vision_club_test',
      JUDGE_TOKEN: 'test-judge-token-0123456789',
      SAVE_GRACE_SECONDS: '0',
      WEB_ORIGIN: 'http://localhost:5173',
    },
    globalSetup: './test/global-setup.js',
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
