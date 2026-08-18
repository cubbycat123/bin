import { defineConfig } from 'vite'

// Standalone build config — deliberately not sharing anything with the
// dashboard's vite.config.js in the repo root. This project builds and
// deploys independently of the dashboard app.
export default defineConfig({
  build: {
    outDir: 'dist',
  },
})
