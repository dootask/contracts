import { createFileRoute } from '@tanstack/react-router'
import { handleExportContracts } from '#/lib/handlers/contracts'

export const Route = createFileRoute('/api/contracts/export')({
  server: {
    handlers: {
      POST: ({ request }: { request: Request }) =>
        handleExportContracts(request),
    },
  },
})
