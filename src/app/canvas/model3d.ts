/** 3D 模型格式识别实现已下移到 app/lib/modelFormat.ts（lib 不得值依赖 canvas，
 *  但 canvas/组件可依赖 lib）。此处保留同名 re-export 兼容既有导入路径。 */
export * from '../lib/modelFormat'
