import { createFileRoute } from '@tanstack/react-router'
import { handleTestAlert } from '#/lib/handlers/contracts'

export const Route = createFileRoute('/api/settings/test-alert')({
  server: {
    handlers: {
      POST: ({ request }: { request: Request }) => handleTestAlert(request),
    },
  },
})
