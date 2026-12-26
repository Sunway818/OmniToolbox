# OmniToolbox · 跨媒体处理与可视化工作流工作室

OmniToolbox 是一套支持 **桌面离线（Tauri 2 + 本地 Python 引擎）** 与 **云端私有部署（Docker Compose + SSH 隧道）** 双模式的跨媒体处理工具箱，覆盖文档、图片、音视频处理与可视化工作流编排。

## 核心能力

- **文档工作室**：PDF 合并 / 拆分 / 旋转 / 压缩 / AES-256 加密解密 / 中文与 Logo 水印（实时样张预览）、离线 RapidOCR 文字识别（并排校对 + 可搜索 PDF）、拍照扫描增强与电子件仿真扫描、Word / PPT / 图片 ↔ PDF 高保真互转。
- **图片工作室**：批量压缩去 EXIF、WebP / JPG / PNG / ICO 互转、缩放旋转、可视化裁剪、中文/Logo 水印实时预览、图片转 PDF、离线 OCR 与扫描件处理。
- **音视频工作室**：视频提取音轨、音频转码、音频裁剪与响度增强、视频压缩 / 时间轴裁剪 / 格式互转 / 高清 GIF 导出。
- **工作流工作室**：节点式自动化流水线编排、逻辑阶段分组、跨工具一键接力、工作流脱敏 JSON 导入导出。
- **双模式安全架构**：
  - **桌面模式（默认 `OMNI_DEPLOY_MODE=desktop`）**：严格本机回环绑定 + `X-Omni-Session` / `HttpOnly` 会话鉴权。
  - **云端模式（`OMNI_DEPLOY_MODE=cloud`）**：免登录签名访客 Cookie（`owner_id` 多用户强隔离）、高危桌面接口自动封锁（`403`）、上传/并发/限流保护与自动 TTL 清理。

## 快速开始

### 1. 本地开发 / 桌面预览（Windows）

```powershell
# 启动桌面端开发模式（自动拉起 Python 引擎与前端）
.\start-dev.ps1

# 或仅启动本地配对浏览器预览
.\start-dev.ps1 -BrowserPreview
```

### 2. Ubuntu 24.04 LTS 私有云端部署（Docker Compose + SSH 隧道）

完整部署说明见 [docs/CLOUD_DEPLOY.md](docs/CLOUD_DEPLOY.md)，也可直接从 [Releases](../../releases) 下载预打包的 `omnitoolbox.zip`：

```bash
cp .env.example .env
sed -i "s/^OMNI_CLOUD_SECRET=.*/OMNI_CLOUD_SECRET=$(openssl rand -hex 32)/" .env
docker compose up -d --build
```

默认仅绑定宿主机 `127.0.0.1:8080`，不开放公网应用端口，在本地电脑通过 SSH 隧道即可访问：

```bash
ssh -N -L 8080:127.0.0.1:8080 <用户名>@<服务器IP>
# 浏览器打开 http://127.0.0.1:8080
```

## 目录结构

```text
OmniToolbox/
├── apps/desktop/          # React 19 + TypeScript + Vite 6 + Tailwind v4 + Tauri 2 前端
├── services/engine/       # Python 3.12 + FastAPI + FFmpeg + LibreOffice + RapidOCR 引擎
├── deploy/                # Dockerfiles、Caddyfile 与 Nginx 反代模板
├── docs/                  # 云端部署指南与设计文档
├── docker-compose.yml     # 私有回环 Docker Compose 编排
└── .env.example           # 云端部署环境变量模板
```

## 开源与安全说明

- 仓库中不包含任何真实密钥、运行缓存或用户文件；实际部署请在本地由 `.env.example` 生成 `.env`。
- 更多架构细节与测试基线见 [PROJECT_STATUS.md](PROJECT_STATUS.md)。
