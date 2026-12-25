import { createFileRoute } from '@tanstack/react-router'
import { handleRenewContract } from '#/lib/handlers/contracts'

export const Route = createFileRoute('/api/contracts/$id/renew')({
  server: {
    handlers: {
      POST: ({
        request,
        params,
      }: {
        request: Request
        params: { id: string }
      }) => handleRenewContract(request, params.id),
    },
  },
})
