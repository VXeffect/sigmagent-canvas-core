/** Axios 错误类型扩展：附加统一的 apiMessage 字段 */
declare module 'axios' {
  export interface AxiosError {
    /** 统一错误消息（从 response.data.error 或 message 中提取） */
    apiMessage?: string
  }
}

export {}
