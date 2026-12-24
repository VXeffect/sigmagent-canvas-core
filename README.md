# sigmagent-canvas-core — 双仓 React 画布单一真源

本仓库是 `sigmagentserver/frontend/src` 与 `Web2LocalAiStudio/Local/src/sigmagent` **已逐字节收敛**的
画布代码的唯一真源（single source of truth），消除这部分双仓复制。`core-manifest.json` 是机器可读的权威清单。

## 目录结构

- `src/<f>`：与 `frontend/src` 相对路径一致的规范实现（82 个非测试文件：`.ts/.tsx/.css`），**逐字节原样复制**，不改写任何 import。
- `src/<t>`（24 个桥接文件）：规范实现中指向**核心之外**的 app 文件的相对依赖（如 `../lib/api`）。
  因为核心文件按原路径迁出后，这些相对路径会落到本仓库不存在的目标；桥接文件把它们转发到消费方应用自身的实现：
  `export * from '@sigmagent-app/<t>';`（有 `export default` 时同时 `export { default } from ...`）。
- `core-manifest.json`：列出 `canonical`、`bridges` 与 `app_specific_overrides`（83 个仍有分歧、留在各自应用内的文件）。

## 消费方式

两个主仓通过 git submodule 挂载同一 commit：

| 消费方 | 挂载点 | `@sigmagent-app` 别名目标 |
|---|---|---|
| `sigmagentserver` | `shared/canvas-core` | `frontend/src` |
| `Web2LocalAiStudio` | `Local/src/sigmagent-core` | `Local/src/sigmagent` |

主仓中每个规范文件位置保留**最小 shim**（`.ts/.tsx` 为 `export { default } from '<rel>/<f>';` + `export * from '<rel>/<f>';` 或纯 `export *`；`.css` 为 `@import '<rel>/<f>';`），因此所有既有 import 不变。

**源码断言测试约束的共享覆盖（9 个）**：部分既有契约测试用 `readFileSync` 直接读实现/CSS 源码文本断言，shim 会让这类测试失败；按最小可行替代，这 9 个文件在 `core-manifest.json:test_constrained_overrides` 登记，两主仓保留与 `src/<f>` **逐字节一致**的本地副本（不是 shim），由 `check_twin_drift.py` 校验字节一致。其余 73 个为 shim。

`<rel>` 是从 shim 所在目录到本仓子模块 `src/` 的相对路径。两仓 tsconfig / Vite 需提供：
1. `@sigmagent-app/*` → 本仓应用 `src/`（供桥接文件解析）；
2. `frontend/tsconfig.json` 移除 `rootDir`（`noEmit: true`，子模块在 `frontend/src` 之外）。

## 修改纪律

- 规范代码只在**本仓库**修改；两主仓对应位置永远是 shim，不得直接改写。
- 变更 commit 后，两主仓各自更新 gitlink 到同一 commit；`scripts/check_twin_drift.py` 校验两侧子模块 HEAD 一致 + shim 一致。
- 83 个 `app_specific_overrides` 与全部 `.test.` 文件保持原位不动，按 `docs/TWIN_SINGLE_SOURCE.md` 单独收敛。
