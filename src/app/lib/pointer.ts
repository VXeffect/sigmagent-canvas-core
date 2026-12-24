export function isPrimaryPointerButton(button: number, pointerType?: string): boolean {
  return button === 0 || (pointerType === 'touch' && button === -1)
}
