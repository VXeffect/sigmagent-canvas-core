/**
 * i18n 词条的**断言辅助**（R606）。
 *
 * **为什么需要**：词条断言此前只有 `toBeTruthy()` / `not.toBe()` 两种形态，
 * 而它们都**证明不了**用例名声称的事：
 *
 * - `toBeTruthy()` 只证明"**非空**"——一个空格 `" "`、一个换行 `"\n"`、
 *   一个占位符 `"TODO"` 都能过。而用例名说的是 "provides a **localized
 *   label**"——要的是"**像样的文案**"。
 * - `not.toBe()` 比的是**引用**——词条若是**函数**（`assetCount: (count) => ...`），
 *   只要本地化的那个函数**不是**英文的**同一个对象**，断言就绿。于是
 *   **未翻译的包装**也绿：
 *   `const fake = (n) => en.common.assetCount(n)` —— 引用不同（绿），
 *   但**输出**是英文原文（未翻译）。
 *
 * **本模块的两种判据**都锚在"**用户看到的文字**"上：
 * - `expectNonBlankText`：是**真的文案**（非空白、非占位）。
 * - `expectTranslatedOutput`：**输出**与英文不同（函数词条按内容比）。
 */
import { expect } from 'vitest'

/** 未翻译的占位符——"有内容"但**不是**内容。 */
const PLACEHOLDER_RE = /^(TODO|TBD|FIXME|xxx|\.\.\.|—|-)$/i

/**
 * 断言一个词条是**真的文案**——非空白、不是占位符。
 *
 * @param value 词条值（通常是 string）
 * @param label 断言标签（出错时显示）
 */
export function expectNonBlankText(value: unknown, label: string): void {
  expect(typeof value, `${label} 必须**是字符串**（不是 undefined/null/对象）`).toBe('string')
  const text = value as string
  expect(text.trim().length, `${label} 不得是**空白**`).toBeGreaterThan(0)
  expect(text.trim(), `${label} 不得是未翻译的占位符`).not.toMatch(PLACEHOLDER_RE)
}

/**
 * 断言一个词条**确实被翻译了**——按**内容**比，不按**引用**比。
 *
 * @param actual 本地化词条
 * @param english 英文词条
 * @param label 断言标签
 * @param sampleArgs 函数词条的**代表性参数**（用于取实际输出）
 */
export function expectTranslatedOutput(
  actual: unknown,
  english: unknown,
  label: string,
  sampleArgs: unknown[] = [],
): void {
  if (typeof english === 'function') {
    // 函数词条：用**代表性参数**取实际输出，与英文输出比。
    const a = (actual as (...args: unknown[]) => unknown)(...sampleArgs)
    const e = (english as (...args: unknown[]) => unknown)(...sampleArgs)
    expect(a, `${label} 的**输出**仍是英文原文（未翻译）`).not.toBe(e)
    return
  }
  expect(actual, `${label} 与英文原文相同（未翻译）`).not.toBe(english)
}
