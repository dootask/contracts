import { createFileRoute } from '@tanstack/react-router'
import { handleDeletePlan, handleUpdatePlan } from '#/lib/handlers/contracts'

export const Route = createFileRoute('/api/plans/$planId')({
  server: {
    handlers: {
      PATCH: ({
        request,
        params,
      }: {
        request: Request
        params: { planId: string }
      }) => handleUpdatePlan(request, params.planId),
      DELETE: ({
        request,
        params,
      }: {
        request: Request
        params: { planId: string }
      }) => handleDeletePlan(request, params.planId),
    },
  },
})
