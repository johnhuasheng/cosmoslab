import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
export default defineConfig({ base: './', plugins: [react(), tailwindcss()], worker: { format: 'es' }, build: { target: 'es2022', chunkSizeWarningLimit: 2500 }, optimizeDeps: { entries: ['index.html', 'dev.html'] }, server: { port: 5173, host: '127.0.0.1', watch: { ignored: ['**/旧版归档/**'] } }, preview: { port: 4173, host: '127.0.0.1' } })
