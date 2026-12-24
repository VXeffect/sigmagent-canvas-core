import type { AccentStyle } from './ui-store'

type AccentLabelKey = 'accentBlue' | 'accentPurple' | 'accentGray' | 'accentObsidian' | 'accentWhite'

interface AccentStyleOption {
  key: AccentStyle
  labelKey: AccentLabelKey
  swatchVar: `--accent-swatch-${AccentStyle}`
}

export const ACCENT_STYLE_OPTIONS: readonly AccentStyleOption[] = [
  { key: 'blue', labelKey: 'accentBlue', swatchVar: '--accent-swatch-blue' },
  { key: 'purple', labelKey: 'accentPurple', swatchVar: '--accent-swatch-purple' },
  { key: 'gray', labelKey: 'accentGray', swatchVar: '--accent-swatch-gray' },
  { key: 'obsidian', labelKey: 'accentObsidian', swatchVar: '--accent-swatch-obsidian' },
  { key: 'white', labelKey: 'accentWhite', swatchVar: '--accent-swatch-white' },
] as const
