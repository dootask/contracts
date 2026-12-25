import { defineTask } from 'nitro/task'
import { runAlertScan } from '#/lib/notifications'

export default defineTask({
  meta: {
    name: 'contracts:alert-scan',
    description: '定时扫描即将到期合同与逾期收付款节点并发送机器人预警',
  },
  async run() {
    const result = await runAlertScan()
    if (result.expiryAlerts > 0 || result.overdueAlerts > 0) {
      console.log('[contracts] alert-scan:', JSON.stringify(result))
    }
    return { result }
  },
})
