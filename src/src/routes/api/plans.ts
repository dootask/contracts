import { createFileRoute } from '@tanstack/react-router'
import { handleListPlans } from '#/lib/handlers/contracts'

export const Route = createFileRoute('/api/plans')({
  server: {
    handlers: {
      GET: ({ request }: { request: Request }) => handleListPlans(request),
    },
  },
})
