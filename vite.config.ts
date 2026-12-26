import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

import pkg from './package.json' with { type: 'json' }

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss()],
  // Sürüm numarası tek yerden gelsin: package.json
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    // Telefon paketine (npm run build:phone) lisans kodu hiç girmez
    __LICENSE__: JSON.stringify(mode !== 'phone'),
  },
  base: './',
  build: { outDir: 'dist' },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'electron/**/*.test.ts'],
  },
}))
