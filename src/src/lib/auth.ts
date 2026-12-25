import { verifyUserToken } from '#/lib/dootask-server'
import type { AuthUser, Contract } from '#/lib/types'

export function getConfiguredAdminIds(): Array<number> {
  return (process.env.CONTRACT_ADMINS || '')
    .split(',')
    .map((s) => Number.parseInt(s.trim(), 10))
    .filter((n) => Number.isInteger(n) && n > 0)
}

export function resolveIsAdmin(
  userid: number,
  identity: Array<string>,
  configuredAdmins: Array<number>,
): boolean {
  const isSysAdmin = identity.includes('admin')
  if (configuredAdmins.length > 0) {
    return configuredAdmins.includes(userid) || isSysAdmin
  }
  return isSysAdmin
}

export function canViewContract(
  user: AuthUser,
  contract: Pick<Contract, 'ownerId' | 'ccUserIds' | 'createdBy'>,
): boolean {
  if (user.isAdmin) return true
  if (contract.ownerId === user.userid) return true
  if (contract.createdBy === user.userid) return true
  if (contract.ccUserIds.includes(user.userid)) return true
  return false
}

export function canEditContract(
  user: AuthUser,
  contract: Pick<Contract, 'ownerId' | 'createdBy'>,
): boolean {
  if (user.isAdmin) return true
  return contract.ownerId === user.userid || contract.createdBy === user.userid
}

/** 仅认 Authorization: Bearer <token>，不信任客户端自报头 */
export function tokenFrom(request: Request): string | null {
  const m = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')
  return m ? m[1] : null
}

export function unauthorized(error = '未提供有效的身份令牌'): Response {
  return Response.json({ error, code: 'UNAUTHORIZED' }, { status: 401 })
}

export function forbidden(error = '无权执行此操作'): Response {
  return Response.json({ error, code: 'FORBIDDEN' }, { status: 403 })
}

export function badRequest(
  error: string,
  code = 'BAD_REQUEST',
  details?: unknown,
): Response {
  const body: Record<string, unknown> = { error, code }
  if (details !== undefined) body.details = details
  return Response.json(body, { status: 400 })
}

export function notFound(error = '资源不存在', code = 'NOT_FOUND'): Response {
  return Response.json({ error, code }, { status: 404 })
}

export async function requireUser(
  request: Request,
): Promise<AuthUser | Response> {
  const token = tokenFrom(request)
  const configured = getConfiguredAdminIds()

  if (token) {
    const verified = await verifyUserToken(token)
    if (!verified) {
      return unauthorized('身份令牌无效或已过期')
    }
    const isAdmin = resolveIsAdmin(
      verified.userid,
      verified.identity,
      configured,
    )
    return {
      userid: verified.userid,
      nickname: verified.nickname,
      email: verified.email,
      avatar: verified.avatar,
      isAdmin,
    }
  }

  if (process.env.NODE_ENV !== 'production') {
    const fallbackId = configured[0] ?? 1
    return {
      userid: fallbackId,
      nickname: '演示管理员',
      email: 'admin@local',
      avatar: '',
      isAdmin: true,
    }
  }

  return unauthorized('未提供有效的身份令牌')
}

export async function requireAdmin(
  request: Request,
): Promise<AuthUser | Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user
  if (!user.isAdmin) {
    return forbidden('仅合同管理员可执行此操作')
  }
  return user
}

export async function readJson<T = Record<string, unknown>>(
  request: Request,
): Promise<T | null> {
  try {
    return (await request.json()) as T
  } catch {
    return null
  }
}
