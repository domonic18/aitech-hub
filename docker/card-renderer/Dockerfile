# card-renderer(M31 批A):HTML→PNG 专职渲染 sidecar;仅容器网内,web 经 CARD_RENDERER_URL 调用。
# 源码住 services/card-renderer/(自包含:lockfile/单测);镜像定义收编 docker/ 目录册
# 构建上下文 = 仓库根(COPY 前缀即源码出处)
FROM node:20-slim

# apt 源:基座镜像的 deb822 源指向 deb.debian.org(明文 80),国内构建机偶发连不通
# 临时改过阿里云镜像;但阿里云 trixie 索引 404 必挂(2026-12-22 实测:网关镜像
# 连红 3 次,同容器复现 apt-get update ~450s 后 rc=100)——默认改回官方源(同容器
# 实测 7s),备用源 tuna(3s)列多 URIs 由 apt 逐个回退;置空则单源。
# 换源写在装包之前,后续 playwright install --with-deps 内部那次 apt 同样走镜像。
ARG APT_MIRROR_HOST="deb.debian.org"
ARG APT_MIRROR_FALLBACK_HOST="mirrors.tuna.tsinghua.edu.cn"

# Noto CJK:中文渲染不豆腐;Noto Color Emoji:emoji 彩色呈现;
# chromium 运行时系统库由 playwright install --with-deps 自装(与 douyin-gateway 同法)
RUN if [ -n "$APT_MIRROR_HOST" ]; then \
      sed -i "s|https\?://deb\.debian\.org|http://${APT_MIRROR_HOST}|g; s|https\?://security\.debian\.org|http://${APT_MIRROR_HOST}|g" \
        /etc/apt/sources.list.d/debian.sources; \
      if [ -n "$APT_MIRROR_FALLBACK_HOST" ]; then \
        sed -i -E "s|^URIs: (http://${APT_MIRROR_HOST}(/[^[:space:]]+))$|URIs: \1 http://${APT_MIRROR_FALLBACK_HOST}\2|" \
          /etc/apt/sources.list.d/debian.sources; \
      fi; \
    fi \
  && apt-get update \
  && apt-get install -y --no-install-recommends fonts-noto-cjk fonts-noto-color-emoji ca-certificates \
  && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production \
  PORT=8011 \
  MEDIA_ROOT=/app/media \
  PLAYWRIGHT_BROWSERS_PATH=/opt/ms-playwright

WORKDIR /app

# 依赖层:跳过 postinstall 全量浏览器下载,只装 chromium 一款(npm ci 需 lockfile)
COPY services/card-renderer/package.json services/card-renderer/package-lock.json ./
RUN npm ci --omit=dev \
  && npx playwright install --with-deps chromium \
  && npm cache clean --force

COPY services/card-renderer/index.js services/card-renderer/validate.js ./

# 媒体卷由 compose ro 挂载到 /app/media(MEDIA_ROOT);--no-sandbox 为容器内 chromium 必需
EXPOSE 8011
CMD ["node", "index.js"]
