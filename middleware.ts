import { NextResponse, type NextRequest } from 'next/server';
import { exceedsBodyLimit } from './lib/request-size';
import { isSameOriginRequest, requiresSameOrigin } from './lib/same-origin';

/**
 * 每个请求生成一次性 nonce 的 CSP。
 * Next.js 会从请求头里的 Content-Security-Policy 读取 nonce，
 * 并自动加到自己注入的内联启动脚本与样式上，因此无需脚本级 unsafe-inline。
 */
export function middleware(request: NextRequest) {
  // 全部 /api/ 写操作统一做一次来源校验（判定逻辑与豁免白名单在 lib/same-origin.ts）：
  // 之前只校验 /api/admin/，/api/account/*、/api/auth/*、/api/search 这些写接口
  // 在跨站 POST 下完全没有来源拦截。单独在每个路由里补 CSRF 容易漏，
  // 登录态 SameSite=Lax 也挡不住「顶层导航 + 老浏览器」这类边角。
  if (
    requiresSameOrigin(request.nextUrl.pathname, request.method) &&
    !isSameOriginRequest(request)
  ) {
    return NextResponse.json({ error: '非法来源' }, { status: 403 });
  }

  // 统一请求体上限：/api/ 下有 20+ 个写接口，其中只有登录、注册、搜索与 CSP 上报
  // 自己在解析前检查了 content-length，其余管理端与账户端接口都会让 request.json()
  // 把任意大的 body 一次性读进内存。这里在进路由之前用头部一次性拒掉超大声明体积。
  // 局限：chunked（无 content-length）请求不由本处兜底，仍依赖各路由的限流与字段校验。
  if (
    requiresSameOrigin(request.nextUrl.pathname, request.method) &&
    exceedsBodyLimit(request.headers)
  ) {
    return NextResponse.json({ error: '请求体过大' }, { status: 413 });
  }

  const nonce = btoa(crypto.randomUUID());
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`,
    `style-src 'self' 'nonce-${nonce}'`,
    // 组件里使用 style={{...}} 生成的内联样式属性无法带 nonce；
    // 样式属性不能执行脚本，单独放开比整体放开 style-src 更收敛。
    "style-src-attr 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
    // 违反上报：report-to 给现代浏览器，report-uri 作旧版兜底。
    'report-to csp-endpoint',
    'report-uri /api/csp-report',
  ].join('; ');

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('Content-Security-Policy', csp);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('Content-Security-Policy', csp);
  return response;
}

export const config = {
  // 使用 Node.js 运行时：本项目依赖 better-sqlite3，Edge 构建会尝试打包它。
  runtime: 'nodejs',
  // 静态资源不需要每次都生成 nonce。
  matcher: ['/((?!_next/static|_next/image).*)'],
};
