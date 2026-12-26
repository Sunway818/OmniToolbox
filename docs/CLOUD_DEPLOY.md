# OmniToolbox Ubuntu 24.04 LTS 私有云端部署指南（Docker Compose + SSH 隧道）

本方案将前端 Web 应用、Python 处理引擎、FFmpeg、LibreOffice（含中文字体）和 RapidOCR 离线模型全部封装在 Docker 容器内。

默认配置面向**个人私有部署**：
- 后端引擎 `engine` 仅在 Docker 内部网络通信，不映射到宿主机。
- Web 入口 `web` 仅绑定宿主机回环地址 **`127.0.0.1:${HTTP_PORT:-8080}:80`**，**不开放任何公网应用端口**。
- 本地电脑通过 **SSH 隧道**安全访问，无需购买域名，也无需在云厂商安全组开放额外 HTTP/HTTPS 端口。

---

## 一、推荐服务器配置

| 服务器规格 | 适用场景 | 推荐 `.env` 参数 |
| --- | --- | --- |
| **2 核 4 GB**（入门推荐） | 个人日常文档、图片、轻度音视频 | `OMNI_MAX_WORKERS=2`，`OMNI_MAX_FILE_MB=100`，`OMNI_MAX_BATCH_MB=200` |
| **4 核 8 GB**（流畅推荐） | 频繁运行 Word/PPT 转 PDF、OCR、视频压缩 | `OMNI_MAX_WORKERS=4`，`OMNI_MAX_FILE_MB=200`，`OMNI_MAX_BATCH_MB=400` |

> 建议给 4 GB 内存服务器配置 2~4 GB Swap，避免大文档/视频转码时触发 OOM。

---

## 二、Ubuntu 24.04 LTS 一键部署步骤

### 1. 安装基础工具与 Docker Compose 插件

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl unzip
curl -fsSL https://get.docker.com | sudo sh
sudo systemctl enable --now docker
sudo usermod -aG docker "$USER"
```

> 执行完 `usermod` 后重新登录一次 SSH（或临时在命令前加 `sudo`）使 Docker 权限生效。

### 2. 解压部署包并生成 `.env`

将 `omnitoolbox.zip` 上传到服务器（例如 `/opt/omnitoolbox.zip`）后执行：

```bash
cd /opt
unzip -q omnitoolbox.zip
cd /opt/omnitoolbox
cp .env.example .env
sed -i "s/^OMNI_CLOUD_SECRET=.*/OMNI_CLOUD_SECRET=$(openssl rand -hex 32)/" .env
```

如需自定义宿主机回环端口（默认 `8080`），可编辑 `.env` 修改 `HTTP_PORT`。

### 3. 构建镜像并后台启动

```bash
docker compose up -d --build
```

首次构建会安装 FFmpeg、LibreOffice、中文字体并预加载 RapidOCR 模型（约 3~5 分钟）。

### 4. 验证仅监听 `127.0.0.1` 且服务健康

```bash
docker compose ps
ss -tlnp | grep 8080
curl -fsS http://127.0.0.1:8080/healthz
```

预期输出：
- `ss` 仅显示 `127.0.0.1:8080`（无 `0.0.0.0` 或 `*` 监听）。
- `curl` 返回 `{"status":"ok","deploy_mode":"cloud"}`。

---

## 三、本地电脑通过 SSH 隧道访问

在你的本地电脑终端（Windows PowerShell / macOS Terminal / Linux）运行：

```bash
ssh -N -L 8080:127.0.0.1:8080 <用户名>@<服务器公网IP>
```

保持该终端窗口开启，然后在本地浏览器打开：

```text
http://127.0.0.1:8080
```

即可直接使用全部工具。

---

## 四、云端安全与隐私机制

开启 `OMNI_DEPLOY_MODE=cloud` 后，引擎自动启用以下保护：
- **会话隔离**：首次访问自动签发 `HttpOnly` 签名 Cookie（`omni_guest`），文件、预览图、任务记录和 SSE 进度流均按 `owner_id` 隔离。
- **桌面高危接口封锁**：`/api/v1/files/register-local`、`/api/v1/settings`、全局存储清理与插件管理接口一律返回 `403`，接口响应隐藏宿主机路径。
- **自动销毁 + 一键清理**：上传文件、预览缓存与成品默认在 `OMNI_CLOUD_RETENTION_MINUTES`（默认 60 分钟）后自动清理，也可在页面「云端状态与隐私」中随时一键清除当前会话文件。

---

## 五、常用运维命令

```bash
# 查看容器运行状态
docker compose ps

# 查看引擎日志
docker compose logs -f engine

# 停止并移除容器（保留持久化数据卷）
docker compose down

# 彻底重置数据卷（清空所有缓存与密钥）
docker compose down -v
```
