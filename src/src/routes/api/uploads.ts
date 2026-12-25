import { createFileRoute } from '@tanstack/react-router'
import { handleUploadFile } from '#/lib/handlers/contracts'

export const Route = createFileRoute('/api/uploads')({
  server: {
    handlers: {
      POST: ({ request }: { request: Request }) => handleUploadFile(request),
    },
  },
})
