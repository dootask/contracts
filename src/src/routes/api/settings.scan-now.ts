import { createFileRoute } from '@tanstack/react-router'
import { handleScanNow } from '#/lib/handlers/contracts'

export const Route = createFileRoute('/api/settings/scan-now')({
  server: {
    handlers: {
      POST: ({ request }: { request: Request }) => handleScanNow(request),
    },
  },
})
