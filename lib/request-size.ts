/**
 * /api/ 写请求的统一体积上限。
 *
 * 取值依据：本项目所有写接口的正常请求体都是小 JSON —— 登录/注册单个对象、
 * 订阅是关键词数组、渠道是单条配置、来源是单个源定义，实际都在几十 KB 内；
 * 2 MiB 留足余量后仍能把「一次读进内存」的放大乘数压到很低。
 * 个别端点更严的限制（登录 8 KiB、注册 16 KiB、搜索与 CSP 上报自带上限）
 * 仍由各自路由在解析前再判一次，这里只兜住没写检查的那些。
 */
export const MAX_API_BODY_BYTES = 2 * 1024 * 1024;

/**
 * 声明体积是否超限。
 *
 * 只读 `content-length` 头部，不接触请求体，因此可以在 middleware 里
 * 对每个请求零成本调用：
 *   - 没有 `content-length`（chunked 上传）时返回 false，此处不做判断，
 *     交给路由自身的限流与字段校验兜底 —— 宁可放过，也不能误伤正常请求；
 *   - `content-length` 不是合法数字时同样放行，由运行时按非法报文处理。
 */
export function exceedsBodyLimit(
  headers: Pick<Headers, 'get'>,
  limit: number = MAX_API_BODY_BYTES,
): boolean {
  const raw = headers.get('content-length');
  if (raw === null) return false;

  const declared = Number(raw);
  if (!Number.isFinite(declared) || declared < 0) return false;
  return declared > limit;
}
