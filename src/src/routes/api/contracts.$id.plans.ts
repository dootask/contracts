import { createFileRoute } from '@tanstack/react-router'
import { handleCreatePlan } from '#/lib/handlers/contracts'

export const Route = createFileRoute('/api/contracts/$id/plans')({
  server: {
    handlers: {
      POST: ({
        request,
        params,
      }: {
        request: Request
        params: { id: string }
      }) => handleCreatePlan(request, params.id),
    },
  },
})
