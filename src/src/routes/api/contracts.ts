import { createFileRoute } from '@tanstack/react-router'
import {
  handleCreateContract,
  handleListContracts,
} from '#/lib/handlers/contracts'

export const Route = createFileRoute('/api/contracts')({
  server: {
    handlers: {
      GET: ({ request }: { request: Request }) => handleListContracts(request),
      POST: ({ request }: { request: Request }) =>
        handleCreateContract(request),
    },
  },
})
