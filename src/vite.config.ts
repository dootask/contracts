import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import viteReact from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { nitro } from 'nitro/vite'

const config = defineConfig({
  base: '/apps/contracts/',
  resolve: { tsconfigPaths: true },
  plugins: [
    nitro({
      baseURL: '/',
      rollupConfig: { external: [/^@sentry\//] },
      experimental: { tasks: true },
      tasks: {
        'contracts:alert-scan': {
          handler: fileURLToPath(
            new URL('./src/tasks/alert-scan.ts', import.meta.url),
          ),
          description: '定时扫描即将到期合同与逾期收付款节点并发送机器人预警',
        },
      },
      scheduledTasks: {
        '*/30 * * * *': ['contracts:alert-scan'],
      },
    }),
    tailwindcss(),
    tanstackStart(),
    viteReact(),
  ],
})

export default config
