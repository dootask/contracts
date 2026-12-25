import { createFileRoute } from '@tanstack/react-router'
import {
  handleDeleteContract,
  handleGetContract,
  handleUpdateContract,
} from '#/lib/handlers/contracts'

export const Route = createFileRoute('/api/contracts/$id')({
  server: {
    handlers: {
      GET: ({ request, params }: { request: Request; params: { id: string } }) =>
        handleGetContract(request, params.id),
      PATCH: ({
        request,
        params,
      }: {
        request: Request
        params: { id: string }
      }) => handleUpdateContract(request, params.id),
      DELETE: ({
        request,
        params,
      }: {
        request: Request
        params: { id: string }
      }) => handleDeleteContract(request, params.id),
    },
  },
})
