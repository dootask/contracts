import { createFileRoute } from '@tanstack/react-router'
import { handleGetUpload } from '#/lib/handlers/contracts'

export const Route = createFileRoute('/api/uploads/$id')({
  server: {
    handlers: {
      GET: ({ request, params }: { request: Request; params: { id: string } }) =>
        handleGetUpload(request, params.id),
    },
  },
})
