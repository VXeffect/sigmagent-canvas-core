type MutationRequest = RequestInit & { mutationKey?: string }

export function createMutationInit(init: MutationRequest = {}, key: string = crypto.randomUUID()): RequestInit {
  const headers = new Headers(init.headers)
  if (!headers.has('Idempotency-Key')) headers.set('Idempotency-Key', key)
  return { ...init, headers }
}

export function mutationOperationKey(path: string, body?: unknown): string {
  let serialized = ''
  try { serialized = JSON.stringify(body ?? '') } catch { serialized = String(body ?? '') }
  return `${path}:${serialized}`
}
