# 部署机器部署指南

本文档说明如何通过仓库内的 [deploy/deploy.sh](../deploy/deploy.sh) 在部署机器上完成 Ogden 850 PWA 的首次部署、离线音频生成、后续迭代发布与线上验收。所有构建、同步、vhost 安装、音频生成和线上校验均封装在 `deploy.sh` 中，无需手动记忆 `uv`、`nohup`、`rsync`、`cp` 或 `curl` 命令。

## 架构拓扑

站点域名的 HTTPS 请求由部署机器上现有 Docker `nginx-proxy` 直接处理：复用部署机器上已有的通配符证书终结 TLS，并通过只读共享挂载 `/var/www:/var/www:ro` 读取容器内 `/var/www/apps/ogden` 目录。前端构建产物与离线音频分目录存放，日常发版只覆盖 `dist/`，不会影响已生成的 `audio/`。

```mermaid
flowchart LR
    Client["浏览器 / Android Chrome"] -->|"HTTPS (部署域名)"| Proxy["nginx-proxy 容器 (80/443)"]
    Proxy -->|"共享挂载 /var/www:/var/www:ro"| Dist["/var/www/apps/ogden/dist"]
    Proxy -->|"共享挂载 /var/www:/var/www:ro"| Audio["/var/www/apps/ogden/audio"]
```

服务器目录布局：

```text
/var/www/apps/ogden/
├── dist/                # Vite 构建产物（deploy.sh sync 步骤覆盖同步）
├── audio/               # 全量离线 MP3（us/、zh/），一次生成长期复用
└── audio-gen.log        # 后台音频生成日志（deploy.sh audio --audio-bg）
```

## 一、一次性前置条件

首次部署前需完成以下环境准备，完成后所有部署与迭代操作均可只通过 `deploy.sh` 完成。`/var/www/apps/ogden` 目录无需手动创建，`deploy.sh sync` 与 `audio` 步骤会自动补齐。

1. 在 DNS 服务商为站点公开域名添加指向部署机器公网 IP 的 `A` 记录（按需添加 `AAAA` 记录）。
2. 确认部署机器上的 `develop-deploy` 已使用最新的 `docker-compose.yml.tmpl`（其中已内置 `/var/www:/var/www:ro` 只读共享挂载，后续新增 `/var/www/apps/<业务>` 无需再次修改 compose），并重建 `nginx-proxy` 服务使其生效：

   ```bash
   docker compose -f /root/packages/develop-deploy/docker-compose.yml up -d nginx
   ```

3. 确认项目仓库已同步到部署机器（如 `/root/packages/Ogden`），并具备 `uv`、`fnm`（或 `node`）与 `rsync`：

   ```bash
   cd /root/packages/Ogden
   chmod +x deploy/deploy.sh
   ./deploy/deploy.sh check
   ```

   `check` 步骤会自动检查本机工具链、`nginx-proxy` 是否已共享挂载、DNS 解析以及 HTTPS 证书 SAN，任何一项不通过都会给出明确提示。

## 二、首次完整部署

在部署机器的仓库根目录按以下顺序执行，全部命令均通过 `deploy.sh` 完成。

```bash
cd /root/packages/Ogden

# 1. 前置检查：工具链 / nginx-proxy 挂载 / DNS / 证书 SAN
./deploy/deploy.sh check

# 2. 词库校验合并 + 前端构建（自动 fnm 切 Node 26）+ 同步 dist + 安装并热重载 vhost
./deploy/deploy.sh vocab build sync vhost

# 3. 优先生成核心 3 维离线音频（2,545 条，约 5~8 分钟）
./deploy/deploy.sh audio --audio-scope core --audio-concurrency 4

# 4. 后台断点续跑补齐全量 6 维音频（7,618 条，日志写入 /var/www/apps/ogden/audio-gen.log）
./deploy/deploy.sh audio --audio-scope all --audio-concurrency 4 --audio-bg

# 5. 实时查看后台音频生成进度（Ctrl+C 仅退出查看，不中断生成）
tail -f /var/www/apps/ogden/audio-gen.log

# 6. 一键验收：挂载 + HTTPS 响应头 + MP3 Range 206/immutable 抽检 + 音频完整度
./deploy/deploy.sh verify
```

也可先预览每一步的配置与执行计划，再正式执行：

```bash
./deploy/deploy.sh --dry-run check vocab build sync vhost
./deploy/deploy.sh --dry-run audio --audio-scope all --audio-bg
```

如需一条命令跑完首次上线全流程（`check pull vocab build sync vhost audio verify`，音频前台生成），可执行：

```bash
./deploy/deploy.sh all --audio-concurrency 4
```

首次部署完成后，打开部署域名验证页面与 PWA 安装入口；离线音频生成期间页面会自动降级使用浏览器内置语音，不影响收听。

## 三、后续迭代部署

日常修改代码并同步到部署机器后，在仓库根目录按改动范围选择对应命令即可。所有场景均只需调用 `deploy.sh`。

| 更新场景 | 执行命令 | 说明 |
| :--- | :--- | :--- |
| **Git 部署的日常更新**（最常用） | `./deploy/deploy.sh pull build sync` | 先 `git pull --ff-only` 拉取最新代码，再构建并同步 `dist/` |
| **已手动 rsync 同步代码，仅改前端** | `./deploy/deploy.sh build sync` | 自动切 Node 26 构建并覆盖 `/var/www/apps/ogden/dist/` |
| **改了原始词库 JSON** | `./deploy/deploy.sh pull vocab build sync` | 重建 `words.json` 与音频清单；若新增文本再执行 `./deploy/deploy.sh audio --audio-bg` 增量生成 |
| **改了虚拟主机配置** | `./deploy/deploy.sh vhost` | 复制 `deploy/nginx.conf` 并执行 `nginx -t && nginx -s reload` |
| **抽样试听新音色** | `./deploy/deploy.sh audio --audio-limit 5 --audio-force --us-voice en-US-AriaNeural --zh-voice zh-CN-YunxiNeural` | 仅生成前 5 条覆盖试听，确认听感后再全量覆盖 |
| **换音色全量重生成** | `./deploy/deploy.sh audio --audio-force --audio-bg` | 后台强制覆盖全部音频，默认使用当前音色配置 |
| **仅做线上巡检** | `./deploy/deploy.sh verify` | 校验挂载、HTTPS 响应头、MP3 Range 抽检与音频完整度 |
| **仅做前置检查** | `./deploy/deploy.sh check` | 校验工具链、挂载、DNS 与证书 SAN |
| **查看步骤或预演** | `./deploy/deploy.sh --list` 或 `./deploy/deploy.sh --dry-run pull build sync` | 列出全部步骤或仅预览配置与步骤顺序 |

日常 `build sync` 会完整保留 `/var/www/apps/ogden/audio/` 目录，且无需重启或重载 `nginx-proxy`。由于 `deploy/nginx.conf` 已对 `index.html`、`sw.js`、`manifest.webmanifest` 设置 `Cache-Control: no-cache`，且前端 PWA 开启自动更新，用户再次打开时即可无感更新到新版本，本地学习进度与标签不受影响。

## 四、步骤与参数速查

`deploy.sh` 支持空格或逗号分隔多个步骤，默认执行 `vocab build sync`。

### 步骤说明

| 步骤 | 作用 |
| :--- | :--- |
| `check` | 检查 `uv`、`rsync`、`fnm`（或 `node`）、`yarn`（或 `npm`）、`docker`、`nginx-proxy` 挂载、DNS 解析与 HTTPS 证书 SAN |
| `pull` | 在仓库根目录执行 `git pull --ff-only`；非 Git 目录自动跳过并提示 |
| `vocab` | 校验并合并原始词库，产出 `web/src/data/words.json` 与 `data/audio-manifest.json` |
| `build` | 自动切换到 `fnm` 管理的 Node 26，安装缺失依赖并构建 `web/dist/` |
| `sync` | 使用 `rsync --delete` 同步 `web/dist/` 到 `/var/www/apps/ogden/dist/`，保留 `audio/` 并放开只读权限 |
| `vhost` | 检查挂载后复制 `deploy/nginx.conf` 到 `vhosts.d/` 并校验热重载 `nginx-proxy` |
| `audio` | 执行 `uv sync` 并调用 `generate_audio.py` 断点续跑生成离线 MP3，完成后放开音频目录只读权限 |
| `verify` | 校验挂载、HTTPS 首页/Manifest/Service Worker 响应头、MP3 Range `206` 与 `immutable` 缓存头，以及音频完整度 |
| `all` | 依次执行 `check pull vocab build sync vhost audio verify` |

### 常用选项

| 选项 | 说明 |
| :--- | :--- |
| `--dry-run` | 仅打印配置与待执行步骤，不实际执行 |
| `--list` | 列出全部可用步骤说明 |
| `-h, --help` | 显示帮助与示例 |
| `--target-dir <dir>` | 静态产物根目录，默认 `/var/www/apps/ogden` |
| `--vhosts-dir <dir>` | `nginx-proxy` 的 vhost 目录，默认 `/root/packages/develop-deploy/conf/nginx/vhosts.d` |
| `--vhost-name <file>` | vhost 文件名，默认由 `deploy.sh` 内置 |
| `--domain <domain>` | 线上校验域名，默认由 `deploy.sh` 内置 |
| `--audio-scope <core\|all>` | 音频生成/校验范围，默认 `all`（`core` 为核心 3 维 2,545 条） |
| `--audio-concurrency <n>` | 音频生成并发数，默认 `4`（限频时建议调至 `2`） |
| `--audio-bg` | 将音频生成放到后台 `nohup` 执行，自动写日志并在完成后 `chmod` |
| `--audio-limit <n>` | 仅生成前 N 条音频用于抽样试听 |
| `--audio-log <file>` | 音频后台生成日志路径，默认 `<target-dir>/audio-gen.log` |
| `--audio-force` | 强制覆盖已存在的 MP3 文件（换音色重生成时使用） |
| `--us-voice <voice>` | 临时覆盖英文音色，默认 `en-US-JennyNeural` |
| `--zh-voice <voice>` | 临时覆盖中文音色，默认 `zh-CN-XiaoxiaoNeural` |
| `--proxy <url>` | 可选 HTTP/HTTPS 代理地址 |
| `--install-vhost` | 兼容参数：未显式指定步骤时在默认步骤末尾追加 `vhost` |

> 所有路径与音频选项均支持同名大写环境变量覆写，例如 `TARGET_DIR`、`DOMAIN`、`AUDIO_SCOPE`、`AUDIO_CONCURRENCY`、`AUDIO_BG`、`AUDIO_LIMIT`、`AUDIO_LOG`、`AUDIO_FORCE`、`US_VOICE`、`ZH_VOICE`、`PROXY`。

### 常用音色参考

| 语言 | 音色名称 | 性别 | 特点 |
| :--- | :--- | :--- | :--- |
| 美式英语（默认） | `en-US-JennyNeural` | 女声 | 清晰自然，与原站同源，推荐首选 |
| 美式英语 | `en-US-AriaNeural` | 女声 | 播报感强，抑扬顿挫明显 |
| 美式英语 | `en-US-AvaNeural` | 女声 | 偏温暖柔和，适合长时间驾驶收听 |
| 美式英语 | `en-US-GuyNeural` | 男声 | 沉稳清晰，适合喜欢男声跟读的用户 |
| 中文普通话（默认） | `zh-CN-XiaoxiaoNeural` | 女声 | 自然流畅，适合短释义朗读，推荐首选 |
| 中文普通话 | `zh-CN-XiaoyiNeural` | 女声 | 语调轻快活泼 |
| 中文普通话 | `zh-CN-YunxiNeural` | 男声 | 稳重播音腔，适合与男声英文搭配 |

更换音色前建议先抽样试听再全量覆盖：

```bash
./deploy/deploy.sh audio --audio-scope core --audio-limit 5 --audio-force \
  --us-voice en-US-AriaNeural --zh-voice zh-CN-YunxiNeural
```

## 五、离线音频生成细节

全量 6 维去重音频共 **7,618 条**（核心 3 维 2,545 条，总计约 36 MB），生成结果按内容短哈希存放于 `/var/www/apps/ogden/audio/us/` 与 `/var/www/apps/ogden/audio/zh/`。`audio` 步骤会自动执行 `uv sync` 安装 `edge-tts` 并断点续跑，已存在且大小不小于 256B 的文件自动跳过。

<!-- prettier-ignore -->
> [!TIP]
> 如果遇到微软限频或网络抖动导致部分条目失败，重新执行同一条 `./deploy/deploy.sh audio` 命令即可自动续跑；若持续超时或出现 403/429，可加上 `--audio-concurrency 2`，或通过 `--proxy http://127.0.0.1:7890` 指定可用代理。

后台生成后可使用 `deploy.sh verify` 一次性检查缺失音频数量与线上 Range 响应：

```bash
./deploy/deploy.sh verify
```

## 六、排障速查

| 现象 | 处理方式 |
| :--- | :--- |
| 页面或音频返回 **404 Not Found** | 执行 `./deploy/deploy.sh check` 确认 `nginx-proxy` 是否已共享挂载 `/var/www`；挂载缺失时按“一次性前置条件”更新 compose 并重建 `nginx` 服务，再执行 `./deploy/deploy.sh vhost` |
| 页面或音频返回 **403 Forbidden** | 执行 `./deploy/deploy.sh sync` 与 `./deploy/deploy.sh audio --audio-bg` 重新放开目录读取权限，或检查 `/var/www/apps/ogden` 权限 |
| 证书报错或域名不匹配 | 执行 `./deploy/deploy.sh check` 查看证书 SAN 是否覆盖部署域名或其通配符域名；未覆盖时更新 `nginx-proxy` 现有证书并执行 `./deploy/deploy.sh vhost` |
| 个别单词仍使用浏览器内置语音朗读 | 执行 `./deploy/deploy.sh verify` 查看缺失列表，再执行 `./deploy/deploy.sh audio --audio-bg` 自动补齐 |
| `edge-tts` 批量生成大量报错 | 降低并发执行 `./deploy/deploy.sh audio --audio-concurrency 2 --audio-bg`，或加 `--proxy` 后重试 |
| 前端发版后页面仍是旧版本 | 执行 `./deploy/deploy.sh verify` 确认 `index.html` 与 `sw.js` 返回 `Cache-Control: no-cache`；必要时强制刷新或重新打开 PWA |
