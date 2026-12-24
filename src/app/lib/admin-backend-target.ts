export function isExpressReadOnlyTarget(target: unknown): boolean {
  if (typeof target !== 'string' || target.trim() === '') return false
  try {
    return new URL(target).port === '4873'
  } catch {
    return false
  }
}
