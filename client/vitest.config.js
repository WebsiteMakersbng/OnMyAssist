import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// AUD-053: component + pure-helper tests for the client. The Vite app
// config stays in vite.config.js; this file only adds the test runner.
export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    include: ['src/**/*.{test,spec}.{js,jsx}']
  }
});
