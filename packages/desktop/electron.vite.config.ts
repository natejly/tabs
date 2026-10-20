import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  main: { plugins: [externalizeDepsPlugin({ exclude: ['@grokbot/protocol'] })] },
  preload: { plugins: [externalizeDepsPlugin({ exclude: ['@grokbot/protocol'] })] },
  renderer: { plugins: [react()], server: { port: 5173, strictPort: true } }
})
