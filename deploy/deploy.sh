#!/usr/bin/env bash
set -euo pipefail

# 在目标机器（如 vps）仓库根目录直接执行，支持按步骤名选择执行 1 到多个步骤。
#
# 用法：
#   ./deploy/deploy.sh [选项...] [步骤...]
#
# 可选步骤（空格或逗号分隔，默认：vocab build sync）：
#   check   前置检查：本机工具、nginx-proxy 挂载、DNS 解析与 HTTPS 证书 SAN
#   pull    在仓库根目录执行 git pull --ff-only 拉取最新代码
#   vocab   校验并合并原始词库，生成 web/src/data/words.json 与 data/audio-manifest.json
#   build   安装缺失的前端依赖（优先 pnpm）并构建 web/dist/
#   sync    将 web/dist/ 同步至 <target-dir>/dist/（保留 audio/）并设置只读权限
#   vhost   检查 nginx-proxy 挂载，复制 deploy/nginx.conf 并校验热重载
#   audio   使用 uv 同步依赖并运行 generate_audio.py 生成离线 MP3
#   verify  校验 nginx-proxy 挂载、HTTPS 入口响应头、MP3 Range 抽检与离线音频完整度
#   all     按顺序执行 check pull vocab build sync vhost audio verify

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"

# 支持同名环境变量覆写默认值
TARGET_DIR="${TARGET_DIR:-/var/www/apps/ogden}"
VHOSTS_DIR="${VHOSTS_DIR:-/root/packages/develop-deploy/conf/nginx/vhosts.d}"
VHOST_NAME="${VHOST_NAME:-ogden.ai2c.art.conf}"
DOMAIN="${DOMAIN:-ogden.ai2c.art}"
AUDIO_SCOPE="${AUDIO_SCOPE:-all}"
AUDIO_CONCURRENCY="${AUDIO_CONCURRENCY:-4}"
US_VOICE="${US_VOICE:-}"
ZH_VOICE="${ZH_VOICE:-}"
PROXY="${PROXY:-}"
AUDIO_FORCE="${AUDIO_FORCE:-0}"
AUDIO_BG="${AUDIO_BG:-0}"
AUDIO_LIMIT="${AUDIO_LIMIT:-}"
AUDIO_LOG="${AUDIO_LOG:-}"
INSTALL_VHOST=0
DRY_RUN=0

# 终端着色：仅当 stdout 为 TTY 且未设置 NO_COLOR 时启用，避免污染日志/管道
if [ -t 1 ] && [ -z "${NO_COLOR:-}" ]; then
  C_RESET=$'\033[0m'
  C_BOLD=$'\033[1m'
  C_DIM=$'\033[2m'
  C_RED=$'\033[31m'
  C_GREEN=$'\033[32m'
  C_YELLOW=$'\033[33m'
  C_BLUE=$'\033[34m'
  C_CYAN=$'\033[36m'
else
  C_RESET='' C_BOLD='' C_DIM='' C_RED='' C_GREEN='' C_YELLOW='' C_BLUE='' C_CYAN=''
fi

info()    { printf '%s%s%s\n' "$C_BLUE" "$*" "$C_RESET"; }
success() { printf '%s%s%s\n' "$C_GREEN" "$*" "$C_RESET"; }
warning() { printf '%s%s%s\n' "$C_YELLOW" "$*" "$C_RESET"; }
error()   { printf '%s%s%s\n' "$C_RED" "$*" "$C_RESET" >&2; }

SPINNER_PID=""
# 加载动画仅在 stderr 为终端时显示
spinner_start() {
  [ -t 2 ] || return 0
  local frames='⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏'
  (
    i=0
    while :; do
      printf '\r%s%s%s ' "$C_CYAN" "${frames:$((i % 10)):1}" "$C_RESET" >&2
      i=$((i + 1))
      sleep 0.1
    done
  ) &
  SPINNER_PID=$!
}

spinner_stop() {
  [ -n "${SPINNER_PID:-}" ] || return 0
  kill "${SPINNER_PID}" 2>/dev/null || true
  wait "${SPINNER_PID}" 2>/dev/null || true
  SPINNER_PID=""
  printf '\r\033[K' >&2
}
trap spinner_stop EXIT

# 前台执行命令：输出实时透传，超过 15s 无输出时周期性提示已耗时，避免看似卡死
run_stream() {
  local label="$1"
  shift
  info "  ${label}"
  "$@" &
  local pid=$! elapsed=0 next=15
  while kill -0 "$pid" 2>/dev/null; do
    sleep 1
    elapsed=$((elapsed + 1))
    if [ "$elapsed" -ge "$next" ]; then
      warning "    … 已运行 ${elapsed}s，仍在进行中"
      next=$((next + 30))
    fi
  done
  wait "$pid"
}

# 静默执行耗时命令：先打印说明，终端下显示加载动画，结束后透出输出（失败时输出到 stderr）
run_quiet() {
  local label="$1"
  shift
  info "  ${label}"
  if [ ! -t 2 ]; then
    "$@"
    return
  fi
  local out status=0
  spinner_start
  out=$("$@" 2>&1) || status=$?
  spinner_stop
  [ -z "${out}" ] || printf '%s\n' "${out}"
  return "${status}"
}

REQUESTED_STEPS=()

print_steps() {
  cat <<'EOF'
可用步骤：
  check   前置检查：本机工具、nginx-proxy 挂载、DNS 解析与 HTTPS 证书 SAN
  pull    在仓库根目录执行 git pull --ff-only 拉取最新代码
  vocab   校验并合并原始词库，产出 web/src/data/words.json 与 data/audio-manifest.json
  build   安装缺失前端依赖（优先 pnpm，否则 npm）并构建 web/dist/
  sync    同步 web/dist/ 至 <target-dir>/dist/（保留 audio/）并放开只读权限
  vhost   检查 nginx-proxy 挂载，安装 deploy/nginx.conf 并校验热重载
  audio   使用 uv sync 并调用 generate_audio.py 断点续跑生成离线 MP3
  verify  校验 nginx-proxy 挂载、HTTPS 响应头、MP3 Range 抽检与音频完整度
  all     展开为全部步骤：check pull vocab build sync vhost audio verify
EOF
}

print_usage() {
  cat <<'EOF'
用法: ./deploy/deploy.sh [选项...] [步骤...]

不指定步骤时默认执行日常发布: vocab build sync
可用逗号或空格分隔多个步骤，例如: ./deploy/deploy.sh build,sync vhost

选项:
  --target-dir <dir>        静态产物根目录（默认: /var/www/apps/ogden）
  --vhosts-dir <dir>        nginx-proxy vhosts 目录（默认: /root/packages/develop-deploy/conf/nginx/vhosts.d）
  --vhost-name <file>       vhost 文件名（默认: ogden.ai2c.art.conf）
  --domain <domain>         验证使用的域名（默认: ogden.ai2c.art）
  --audio-scope <core|all>  音频生成/校验范围（默认: all）
  --audio-concurrency <n>   音频生成并发数（默认: 4）
  --us-voice <voice>        临时覆盖英文音色
  --zh-voice <voice>        临时覆盖中文音色
  --proxy <url>             可选 HTTP/HTTPS 代理地址
  --audio-force             强制覆盖已存在的 MP3 文件
  --audio-bg                将音频生成放到后台 nohup 执行并写入日志
  --audio-limit <n>         仅生成前 N 条音频用于抽样试听
  --audio-log <file>        音频后台生成日志路径（默认: <target-dir>/audio-gen.log）
  --install-vhost           兼容参数：未显式指定步骤时在默认步骤末尾追加 vhost
  --dry-run                 仅打印配置与待执行步骤，不实际执行
  --list                    列出全部可用步骤说明
  -h, --help                显示帮助信息

常用示例:
  ./deploy/deploy.sh check                           # 仅做部署前置检查
  ./deploy/deploy.sh pull build sync                 # 更新迭代：拉取最新代码并重建同步
  ./deploy/deploy.sh                                 # 日常发版：vocab build sync
  ./deploy/deploy.sh vocab build sync vhost          # 首次上线并安装/重载 vhost
  ./deploy/deploy.sh build,sync                      # 仅重新构建并同步前端
  ./deploy/deploy.sh vhost                           # 仅更新 vhost 并热重载 nginx-proxy
  ./deploy/deploy.sh audio --audio-scope core        # 仅生成核心维度离线音频（单词/中文/例句/英文释义/拼写/例句中文/核心画面）
  ./deploy/deploy.sh audio --audio-scope all --audio-bg  # 后台生成全量音频并写日志
  ./deploy/deploy.sh audio --audio-limit 5 --audio-force # 抽样生成 5 条试听覆盖
  ./deploy/deploy.sh all --audio-concurrency 2       # 执行全流程并限制音频并发为 2
  ./deploy/deploy.sh verify                          # 仅校验挂载、HTTPS、Range 与音频完整度
EOF
}

require_value() {
  local opt="$1"
  local remaining="$2"
  if [ "$remaining" -lt 2 ]; then
    error "参数错误: ${opt} 缺少取值"
    exit 1
  fi
}

check_nginx_mount() {
  local dest ok=0
  while IFS= read -r dest; do
    if [ -z "$dest" ]; then
      continue
    fi
    if [ "$dest" = "$TARGET_DIR" ]; then
      ok=1
      break
    fi
    case "$TARGET_DIR" in
      "${dest%/}/"*)
        ok=1
        break
        ;;
    esac
  done <<EOF
$(docker inspect -f '{{range .Mounts}}{{.Destination}}{{println}}{{end}}' nginx-proxy 2>/dev/null || true)
EOF
  if [ "$ok" -ne 1 ]; then
    warning "检测到 nginx-proxy 尚未挂载 ${TARGET_DIR} 或其上级共享目录（推荐挂载 /var/www:/var/www:ro），请先为 nginx-proxy 补充只读挂载并重建容器，否则静态文件会返回 404。"
    return 1
  fi
  return 0
}

step_check() {
  local failed=0

  info "[check] 检查本机工具链..."
  local tool
  for tool in uv rsync; do
    if command -v "$tool" >/dev/null 2>&1; then
      success "  正常: ${tool}"
    else
      error "  缺失: ${tool}"
      failed=1
    fi
  done
  if command -v fnm >/dev/null 2>&1; then
    success "  正常: fnm ($(fnm --version))"
  elif command -v node >/dev/null 2>&1; then
    warning "  警告: 未找到 fnm，将回退使用系统 node ($(node -v))"
  else
    error "  缺失: fnm 或 node"
    failed=1
  fi
  if command -v pnpm >/dev/null 2>&1; then
    success "  正常: pnpm ($(pnpm -v))"
  elif command -v npm >/dev/null 2>&1; then
    warning "  警告: 未找到 pnpm，将回退使用 npm ($(npm -v))"
  else
    error "  缺失: pnpm 或 npm"
    failed=1
  fi
  if command -v docker >/dev/null 2>&1; then
    success "  正常: docker"
    if check_nginx_mount; then
      success "  正常: nginx-proxy 已挂载 ${TARGET_DIR}"
    else
      failed=1
    fi
  else
    warning "  警告: 未找到 docker，跳过 nginx-proxy 挂载检查"
  fi

  info "[check] 检查可用内存..."
  if command -v free >/dev/null 2>&1; then
    local avail_mb
    avail_mb="$(free -m | awk '/^Mem:/ {print $7}')"
    if [ -n "$avail_mb" ] && [ "$avail_mb" -lt 300 ]; then
      warning "  可用内存仅 ${avail_mb}MB（<300MB），pnpm/node 可能因内存不足卡死或被 OOM kill，建议加 swap 或释放内存"
      failed=1
    elif [ -n "$avail_mb" ] && [ "$avail_mb" -lt 800 ]; then
      warning "  可用内存 ${avail_mb}MB 偏低（<800MB），构建期间建议关注内存占用"
    else
      success "  可用内存 ${avail_mb:-未知}MB"
    fi
  else
    warning "  未找到 free，跳过内存检查"
  fi

  info "[check] 检查 DNS 解析 (${DOMAIN})..."
  local resolved=""
  if command -v getent >/dev/null 2>&1; then
    resolved="$(getent hosts "$DOMAIN" 2>/dev/null | awk 'NR==1 {print $1}' || true)"
  fi
  if [ -z "$resolved" ] && command -v python3 >/dev/null 2>&1; then
    resolved="$(python3 -c 'import socket, sys; print(socket.gethostbyname(sys.argv[1]))' "$DOMAIN" 2>/dev/null || true)"
  fi
  if [ -n "$resolved" ]; then
    success "  正常: ${DOMAIN} -> ${resolved}"
  else
    error "  无法解析 ${DOMAIN}，请先配置 DNS A 记录"
    failed=1
  fi

  info "[check] 检查 HTTPS 证书 SAN (${DOMAIN}:443)..."
  if command -v openssl >/dev/null 2>&1; then
    local connect_cmd=(openssl s_client -servername "$DOMAIN" -connect "${DOMAIN}:443")
    if command -v timeout >/dev/null 2>&1; then
      connect_cmd=(timeout 10 "${connect_cmd[@]}")
    fi
    local san wildcard
    wildcard="*.${DOMAIN#*.}"
    san="$("${connect_cmd[@]}" </dev/null 2>/dev/null | openssl x509 -noout -ext subjectAltName 2>/dev/null || true)"
    if printf '%s\n' "$san" | grep -Fq "DNS:${DOMAIN}" || printf '%s\n' "$san" | grep -Fq "DNS:${wildcard}"; then
      success "  正常: 证书覆盖 ${DOMAIN}（或 ${wildcard}）"
    else
      error "  证书 SAN 未覆盖 ${DOMAIN} 或 ${wildcard}: ${san:-<获取失败>}"
      failed=1
    fi
  else
    warning "  警告: 未找到 openssl，跳过证书 SAN 检查"
  fi

  if [ "$failed" -ne 0 ]; then
    error "[check] 前置检查存在未通过项，请修复后重试"
    return 1
  fi
  success "[check] 前置检查全部通过"
}

step_pull() {
  if ! command -v git >/dev/null 2>&1; then
    warning "[pull] 未找到 git，跳过代码拉取"
    return 0
  fi
  if ! git -C "$ROOT_DIR" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    warning "[pull] ${ROOT_DIR} 不是 git 仓库，跳过代码拉取"
    return 0
  fi
  info "[pull] 拉取最新代码: git pull --ff-only"
  # 禁用凭据交互提示，避免 SSH/HTTPS 认证等待输入时卡死
  GIT_TERMINAL_PROMPT=0 git -C "$ROOT_DIR" pull --ff-only
}

step_vocab() {
  if command -v uv >/dev/null 2>&1 && [ -d "$ROOT_DIR/.venv" ]; then
    uv run --no-sync --project "$ROOT_DIR" python "$ROOT_DIR/scripts/build_vocab.py"
  else
    python3 "$ROOT_DIR/scripts/build_vocab.py"
  fi
}

step_build() {
  (
    cd "$ROOT_DIR/web"
    export PATH="$HOME/.local/share/fnm:$HOME/.fnm:/opt/homebrew/bin:$PATH"
    if command -v fnm >/dev/null 2>&1; then
      eval "$(fnm env --shell bash)"
      fnm use --install-if-missing
    fi
    info "使用 Node: $(node -v)"
    # CI=1 禁用包管理器的交互式确认，防止无 TTY 输入时挂起
    if command -v pnpm >/dev/null 2>&1; then
      run_stream "安装前端依赖 (pnpm install --frozen-lockfile)" env CI=1 pnpm install --frozen-lockfile
      run_stream "构建前端 (pnpm build)" env CI=1 pnpm build
    else
      if [ ! -d "node_modules" ]; then
        run_stream "安装前端依赖 (npm install)" env CI=1 npm install
      fi
      run_stream "构建前端 (npm run build)" env CI=1 npm run build
    fi
  )
}

step_sync() {
  if ! command -v rsync >/dev/null 2>&1; then
    error "未找到 rsync，请先安装 rsync 后重试"
    exit 1
  fi
  if [ ! -d "$ROOT_DIR/web/dist" ]; then
    error "未找到 $ROOT_DIR/web/dist，请先执行 build 步骤"
    exit 1
  fi
  mkdir -p "${TARGET_DIR}/dist" "${TARGET_DIR}/audio"
  run_quiet "同步 web/dist/ -> ${TARGET_DIR}/dist/" rsync -a --delete "$ROOT_DIR/web/dist/" "${TARGET_DIR}/dist/"
  run_quiet "设置只读权限 ${TARGET_DIR}/dist" chmod -R a+rX "${TARGET_DIR}/dist"
  success "已同步至 ${TARGET_DIR}/dist/（保留 ${TARGET_DIR}/audio/，无需重启或重载 nginx-proxy）"
}

step_vhost() {
  check_nginx_mount || true
  cp "$ROOT_DIR/deploy/nginx.conf" "${VHOSTS_DIR}/${VHOST_NAME}"
  run_quiet "校验并热重载 nginx-proxy" bash -c 'docker exec nginx-proxy nginx -t && docker exec nginx-proxy nginx -s reload'
  success "已安装并热重载 vhost: ${VHOSTS_DIR}/${VHOST_NAME}"
}

step_audio() {
  if ! command -v uv >/dev/null 2>&1; then
    error "未找到 uv，请先安装 uv 后重试"
    exit 1
  fi
  mkdir -p "${TARGET_DIR}/audio"
  run_quiet "同步 Python 依赖（uv sync）" uv sync --project "$ROOT_DIR"
  local cmd=(
    uv run --no-sync --project "$ROOT_DIR" python "$ROOT_DIR/scripts/generate_audio.py"
    --out "${TARGET_DIR}/audio"
    --scope "${AUDIO_SCOPE}"
    --concurrency "${AUDIO_CONCURRENCY}"
  )
  if [ -n "$US_VOICE" ]; then
    cmd+=(--us-voice "$US_VOICE")
  fi
  if [ -n "$ZH_VOICE" ]; then
    cmd+=(--zh-voice "$ZH_VOICE")
  fi
  if [ -n "$PROXY" ]; then
    cmd+=(--proxy "$PROXY")
  fi
  if [ "$AUDIO_FORCE" -eq 1 ]; then
    cmd+=(--force)
  fi
  if [ -n "$AUDIO_LIMIT" ]; then
    cmd+=(--limit "$AUDIO_LIMIT")
  fi
  if [ "$AUDIO_BG" -eq 1 ]; then
    mkdir -p "$(dirname "$AUDIO_LOG")"
    AUDIO_CHMOD_DIR="${TARGET_DIR}/audio" nohup bash -c '"$@"; rc=$?; chmod -R a+rX "$AUDIO_CHMOD_DIR"; exit $rc' _ "${cmd[@]}" >"$AUDIO_LOG" 2>&1 &
    local pid=$!
    info "已在后台启动音频生成 (PID: ${pid})，日志: ${AUDIO_LOG}"
    info "查看进度: tail -f ${AUDIO_LOG}"
    return 0
  fi
  run_stream "生成离线音频 (${AUDIO_SCOPE})" "${cmd[@]}"
  run_quiet "设置音频目录只读权限 ${TARGET_DIR}/audio" chmod -R a+rX "${TARGET_DIR}/audio"
}

step_verify() {
  info "[verify] 检查 nginx-proxy 挂载..."
  if check_nginx_mount; then
    success "  挂载正常: ${TARGET_DIR}"
  fi

  info "[verify] 检查 HTTPS 入口响应..."
  local path
  for path in "/" "/manifest.webmanifest" "/sw.js"; do
    echo "--- https://${DOMAIN}${path} ---"
    curl -fsSI "https://${DOMAIN}${path}" | head -n 10
  done

  info "[verify] 抽查线上 MP3 Range 分段与缓存头..."
  local sample
  sample="$(find "${TARGET_DIR}/audio/us" -maxdepth 1 -type f -name '*.mp3' 2>/dev/null | sort | head -n 1 || true)"
  if [ -z "$sample" ]; then
    warning "  未在 ${TARGET_DIR}/audio/us 找到可抽检的 MP3，跳过 Range 抽检"
  else
    local sample_name audio_url headers status_line
    sample_name="$(basename "$sample")"
    audio_url="https://${DOMAIN}/audio/us/${sample_name}"
    headers="$(curl -fsS -D - -o /dev/null -H 'Range: bytes=0-1023' "$audio_url" | tr -d '\r')"
    status_line="$(printf '%s\n' "$headers" | awk 'NR==1 {print}')"
    echo "--- ${audio_url} (Range 0-1023) ---"
    echo "${status_line}"
    printf '%s\n' "$headers" | grep -Ei '^(cache-control|accept-ranges|content-range):' || true
    if ! printf '%s\n' "$status_line" | grep -q ' 206 '; then
      error "  Range 抽检失败: 期望 206 Partial Content，实际: ${status_line}"
      return 1
    fi
    if ! printf '%s\n' "$headers" | grep -Eiq '^cache-control:.*immutable'; then
      error "  Range 抽检失败: 缺少 immutable Cache-Control 响应头"
      return 1
    fi
    success "  Range 抽检通过"
  fi

  info "[verify] 检查离线音频完整度 (${AUDIO_SCOPE})..."
  if command -v uv >/dev/null 2>&1 && [ -d "$ROOT_DIR/.venv" ]; then
    uv run --no-sync --project "$ROOT_DIR" python "$ROOT_DIR/scripts/generate_audio.py" \
      --out "${TARGET_DIR}/audio" \
      --scope "${AUDIO_SCOPE}" \
      --verify-only
  else
    python3 "$ROOT_DIR/scripts/generate_audio.py" \
      --out "${TARGET_DIR}/audio" \
      --scope "${AUDIO_SCOPE}" \
      --verify-only
  fi
}

dispatch_step() {
  case "$1" in
    check) step_check ;;
    pull) step_pull ;;
    vocab) step_vocab ;;
    build) step_build ;;
    sync) step_sync ;;
    vhost) step_vhost ;;
    audio) step_audio ;;
    verify) step_verify ;;
    *)
      error "未知步骤: $1"
      exit 1
      ;;
  esac
}

add_unique_step() {
  local candidate="$1"
  local existing
  for existing in ${PLAN_STEPS[@]+"${PLAN_STEPS[@]}"}; do
    if [ "$existing" = "$candidate" ]; then
      return 0
    fi
  done
  PLAN_STEPS+=("$candidate")
}

parse_args() {
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --target-dir)
        require_value "$1" "$#"
        TARGET_DIR="$2"
        shift 2
        ;;
      --vhosts-dir)
        require_value "$1" "$#"
        VHOSTS_DIR="$2"
        shift 2
        ;;
      --vhost-name)
        require_value "$1" "$#"
        VHOST_NAME="$2"
        shift 2
        ;;
      --domain)
        require_value "$1" "$#"
        DOMAIN="$2"
        shift 2
        ;;
      --audio-scope)
        require_value "$1" "$#"
        AUDIO_SCOPE="$2"
        shift 2
        ;;
      --audio-concurrency)
        require_value "$1" "$#"
        AUDIO_CONCURRENCY="$2"
        shift 2
        ;;
      --us-voice)
        require_value "$1" "$#"
        US_VOICE="$2"
        shift 2
        ;;
      --zh-voice)
        require_value "$1" "$#"
        ZH_VOICE="$2"
        shift 2
        ;;
      --proxy)
        require_value "$1" "$#"
        PROXY="$2"
        shift 2
        ;;
      --audio-force)
        AUDIO_FORCE=1
        shift
        ;;
      --audio-bg)
        AUDIO_BG=1
        shift
        ;;
      --audio-limit)
        require_value "$1" "$#"
        AUDIO_LIMIT="$2"
        shift 2
        ;;
      --audio-log)
        require_value "$1" "$#"
        AUDIO_LOG="$2"
        shift 2
        ;;
      --install-vhost)
        INSTALL_VHOST=1
        shift
        ;;
      --dry-run)
        DRY_RUN=1
        shift
        ;;
      --list)
        print_steps
        exit 0
        ;;
      -h|--help)
        print_usage
        exit 0
        ;;
      --)
        shift
        while [ "$#" -gt 0 ]; do
          REQUESTED_STEPS+=("$1")
          shift
        done
        ;;
      -*)
        error "未知选项: $1（使用 --help 查看用法）"
        exit 1
        ;;
      *)
        REQUESTED_STEPS+=("$1")
        shift
        ;;
    esac
  done
}

build_step_plan() {
  PLAN_STEPS=()

  if [ "${#REQUESTED_STEPS[@]}" -eq 0 ]; then
    REQUESTED_STEPS=(vocab build sync)
    if [ "$INSTALL_VHOST" -eq 1 ]; then
      REQUESTED_STEPS+=(vhost)
    fi
  elif [ "$INSTALL_VHOST" -eq 1 ]; then
    REQUESTED_STEPS+=(vhost)
  fi

  local raw token
  for raw in "${REQUESTED_STEPS[@]}"; do
    IFS=',' read -r -a tokens <<< "$raw"
    for token in ${tokens[@]+"${tokens[@]}"}; do
      if [ -z "$token" ]; then
        continue
      fi
      case "$token" in
        all)
          add_unique_step check
          add_unique_step pull
          add_unique_step vocab
          add_unique_step build
          add_unique_step sync
          add_unique_step vhost
          add_unique_step audio
          add_unique_step verify
          ;;
        check|pull|vocab|build|sync|vhost|audio|verify)
          add_unique_step "$token"
          ;;
        *)
          error "未知步骤: ${token}"
          print_steps >&2
          exit 1
          ;;
      esac
    done
  done

  if [ "${#PLAN_STEPS[@]}" -eq 0 ]; then
    error "未解析到任何有效步骤"
    exit 1
  fi

  case "$AUDIO_SCOPE" in
    core|all) ;;
    *)
      error "参数错误: --audio-scope 仅支持 core 或 all，当前为 ${AUDIO_SCOPE}"
      exit 1
      ;;
  esac

  if [ -z "$AUDIO_LOG" ]; then
    AUDIO_LOG="${TARGET_DIR}/audio-gen.log"
  fi

  if [ -n "$AUDIO_LIMIT" ]; then
    case "$AUDIO_LIMIT" in
      *[!0-9]*)
        error "参数错误: --audio-limit 需为正整数，当前为 ${AUDIO_LIMIT}"
        exit 1
        ;;
      *)
        if [ "$AUDIO_LIMIT" -lt 1 ]; then
          error "参数错误: --audio-limit 需为正整数，当前为 ${AUDIO_LIMIT}"
          exit 1
        fi
        ;;
    esac
  fi
}

main() {
  parse_args "$@"
  build_step_plan

  local total="${#PLAN_STEPS[@]}"
  if [ "$DRY_RUN" -eq 1 ]; then
    info "[dry-run] 配置:"
    echo "  TARGET_DIR=${TARGET_DIR}"
    echo "  VHOSTS_DIR=${VHOSTS_DIR}"
    echo "  VHOST_NAME=${VHOST_NAME}"
    echo "  DOMAIN=${DOMAIN}"
    echo "  AUDIO_SCOPE=${AUDIO_SCOPE}"
    echo "  AUDIO_CONCURRENCY=${AUDIO_CONCURRENCY}"
    if [ -n "$US_VOICE" ]; then echo "  US_VOICE=${US_VOICE}"; fi
    if [ -n "$ZH_VOICE" ]; then echo "  ZH_VOICE=${ZH_VOICE}"; fi
    if [ -n "$PROXY" ]; then echo "  PROXY=${PROXY}"; fi
    if [ "$AUDIO_FORCE" -eq 1 ]; then echo "  AUDIO_FORCE=1"; fi
    if [ "$AUDIO_BG" -eq 1 ]; then echo "  AUDIO_BG=1"; fi
    if [ -n "$AUDIO_LIMIT" ]; then echo "  AUDIO_LIMIT=${AUDIO_LIMIT}"; fi
    if [ "$AUDIO_BG" -eq 1 ]; then echo "  AUDIO_LOG=${AUDIO_LOG}"; fi
    info "[dry-run] 待执行步骤 (${total}): ${PLAN_STEPS[*]}"
    exit 0
  fi

  local idx=0 step
  for step in "${PLAN_STEPS[@]}"; do
    idx=$((idx + 1))
    printf '\n%s%s=== [%d/%d] 执行步骤: %s ===%s\n' "$C_BOLD" "$C_CYAN" "$idx" "$total" "$step" "$C_RESET"
    dispatch_step "$step"
    success "  [${step}] 完成"
  done

  printf '\n'
  success "已完成全部指定步骤: ${PLAN_STEPS[*]}"
}

main "$@"
