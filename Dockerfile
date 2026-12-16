# syntax=docker/dockerfile:1

# ---------------------------------------------------------------------------
# 不再把第三方 npm 镜像源写成默认值。
# 供应链风险：默认指向 npmmirror 时，所有镜像构建都在信任一个非官方 registry，
# 一旦其内容被投毒，镜像即被污染。默认使用官方 registry；
# 需要加速请显式传 --build-arg NPM_REGISTRY=... 并在团队内评审该源。
# ---------------------------------------------------------------------------
ARG APK_MIRROR=https://dl-cdn.alpinelinux.org/alpine
ARG NPM_REGISTRY=https://registry.npmjs.org

# TODO(pin): 需联网固定 digest —— 本机到 auth.docker.io / registry-1.docker.io
# 全部超时，无法取得 node:22-alpine 的真实 sha256，未验证，禁止编造。
# 网络可用后应改为：node:22-alpine@sha256:<real-digest>
FROM node:25-alpine AS deps
ARG APK_MIRROR
ARG NPM_REGISTRY
WORKDIR /app
# 默认值与下面 sed 的匹配串完全相同，替换为 no-op，即不传 build-arg 时走官方源；国内加速请显式传 --build-arg APK_MIRROR=...
RUN sed -i "s#https://dl-cdn.alpinelinux.org/alpine#${APK_MIRROR}#g" /etc/apk/repositories \
    && apk add --no-cache libc6-compat python3 make g++
COPY package.json package-lock.json ./
RUN npm config set registry "${NPM_REGISTRY}" \
    && npm ci --no-audit --no-fund

# TODO(pin): 需联网固定 digest（同上，未验证）
FROM node:25-alpine AS builder
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
# 原来是 `COPY . .`，会把 .env / 本地 data/*.db / 构建产物一起塞进层。
# 改为只拷贝构建真正需要的源码与配置，node_modules 由 deps 阶段提供、
# .next 由本阶段生成，二者都不会被上下文覆盖。
COPY package.json package-lock.json ./
COPY next.config.ts tsconfig.json next-env.d.ts postcss.config.mjs eslint.config.mjs ./
COPY middleware.ts instrumentation.ts ./
COPY app ./app
COPY components ./components
COPY lib ./lib
COPY hooks ./hooks
COPY public ./public
RUN npm run build

# TODO(pin): 需联网固定 digest（同上，未验证）
FROM node:25-alpine AS runner
ARG APK_MIRROR
WORKDIR /app

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0

RUN sed -i "s#https://dl-cdn.alpinelinux.org/alpine#${APK_MIRROR}#g" /etc/apk/repositories \
    && apk add --no-cache libc6-compat libstdc++ tzdata su-exec \
    && addgroup -g 1001 -S nodejs \
    && adduser -S nextjs -u 1001

COPY --from=builder /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh

RUN chmod +x /usr/local/bin/docker-entrypoint.sh \
    && mkdir -p /app/data \
    && chown nextjs:nodejs /app/data

EXPOSE 3000

ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
CMD ["node", "server.js"]
