# Ogden 850 · 英语核心词卡 PWA

基于 Charles Kay Ogden 的 *Basic English (850 words)* 构建的纯静态 PWA 背词应用，专为 **碎片时间断点续学**、**自定义标签组合筛选** 与 **Android 车载支架常亮自动听背** 设计，支持一键公开分享。

技术设计细节见 [docs/technical-design.md](docs/technical-design.md)，部署机器本机部署与离线音频生成指南见 [docs/deploy-and-audio.md](docs/deploy-and-audio.md)。

## 目录结构

- `pyproject.toml` / `.python-version`：`uv` 管理的 Python 3.14 工具依赖配置（`edge-tts`）
- `.node-version` / `web/.node-version`：`fnm` 管理的 Node 26 版本声明
- `data/raw/`：原始 850 词 JSON 数据与参考文本
- `data/audio-manifest.json`：全量 7,618 条去重音频生成清单（核心 3 维 2,545 条；默认美音 `en-US-JennyNeural` + 中文 `zh-CN-XiaoxiaoNeural`）
- `reference/ogden.html`：原站抓取参考页面
- `scripts/build_vocab.py`：清洗修复原始 JSON 并产出 `web/src/data/words.json`
- `scripts/generate_audio.py`：基于 `edge-tts` 断点续跑批量生成全量离线 MP3（支持音色覆盖、试听列举、代理与强制重生成）
- `web/`：Vite + React + TypeScript + `vite-plugin-pwa` 前端工程
- `sync/`：Cloudflare Workers + KV 云端同步端点（`GET/PUT /sync/<token>`，token 即同步密钥）
- `deploy/`：部署机器部署配置（`nginx.conf` 虚拟主机模板、`deploy.sh` 本机部署脚本）

## 本地开发

```bash
# 1. 同步 Python 依赖（使用 uv）并按需重建词库
uv sync
uv run python scripts/build_vocab.py

# 2. 启动前端开发服务器（支持 HMR 热加载；无本地音频时自动降级浏览器 Web Speech API）
pnpm install    # 也可在根目录直接执行 pnpm install
pnpm dev        # 或 pnpm -C web dev
```

## 在部署机器本机部署与生成离线音频

将整个项目同步至部署机器后，现有 Docker `nginx-proxy` 直接只读共享挂载 `/var/www:/var/www:ro`，托管 `/var/www/apps/ogden` 下的 `dist/` 与 `audio/`；完整部署与迭代步骤请查阅独立部署文档 [docs/deploy-and-audio.md](docs/deploy-and-audio.md)。

```bash
# 1. 查看全部可选步骤（check / pull / vocab / build / sync / vhost / audio / verify / all）
chmod +x deploy/deploy.sh
./deploy/deploy.sh --list

# 2. 前置检查：本机工具、nginx-proxy 挂载、DNS 解析与证书 SAN
./deploy/deploy.sh check

# 3. 首次部署：构建词库与前端、同步至 /var/www/apps/ogden/dist 并安装重载 vhost
./deploy/deploy.sh vocab build sync vhost

# 4. 日常发版（默认执行 vocab build sync，不触碰 audio/ 且无需重载 nginx-proxy）
./deploy/deploy.sh

# 5. Git 部署方式更新迭代：拉取最新代码并重建同步
./deploy/deploy.sh pull build sync

# 6. 仅生成离线音频（支持 --audio-bg 后台生成、--audio-limit 抽样、断点续跑）
./deploy/deploy.sh audio --audio-scope all --audio-concurrency 4 --audio-bg
```

## 云端同步（多端共用进度）

进度默认只保存在浏览器 `localStorage`。如需多端同步，可部署 `sync/` 下的 Cloudflare Worker（KV 存储整份状态 JSON）：

```bash
cd sync
npx wrangler login
npx wrangler kv namespace create OGDN_SYNC   # 把返回的 id 填入 wrangler.toml
npx wrangler deploy                          # 得到 https://<worker>.workers.dev
```

同步地址格式为 `https://<worker>.workers.dev/sync/<token>`，`<token>` 自定一段随机字符串（如 `openssl rand -hex 16`），它就是共享密钥。在 App「配置与备份 → 云端同步」中粘贴该地址即完成连接；之后改动自动防抖上传，其他设备粘贴同一地址即可拉取合并（按 `updatedAt` 取新，标注/断点逐条合并）。注意 KV 为最终一致，跨设备同时写入可能有约 1 分钟延迟。
