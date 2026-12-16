# 云服务器部署指南

铁大铁骑是**纯静态项目**：没有构建步骤、没有数据库、没有后端接口，运行时也不依赖任何外部 CDN。浏览器直接加载 HTML / CSS / ES Modules / GLB / 3DGS 资源即可。

推荐架构：**Nginx 直接托管静态文件 + 域名 + HTTPS**。Node 的 `server.mjs` 也可以直接运行，适合先快速验证，或在云平台只允许 Node 进程时使用。

## 1. 上传什么

运行必需：

```
index.html
styles.css
src/
assets/
vendor/
```

如果打算用 Node 直接启动，再加：

```
package.json
server.mjs
```

建议排除（不参与运行，且会让上传体积从约 131MB 膨胀到 360MB+）：

- `.git/`：约 173MB
- `docs/`：截图和设计文档约 60MB
- `tests/`、`tools/`、`legacy/`
- `start.bat`、`.coze`

运行时文件共 **44 个、约 131MB**，其中最大的文件是 `assets/v3gs/scene.sog`（约 42.8MB）和 `assets/v3/textures/*.png`（约 55MB）。这些文件**都要上传**，3DGS 实景与写实校园贴图依赖它们。

## 2. 服务器准备（Ubuntu 22.04 / 24.04）

假设云服务器登录用户为 `root`，公网地址为 `SERVER_IP`，想用的域名为 `GAME_DOMAIN`（DNS 的 A 记录先指向 `SERVER_IP`）。

```bash
# 本机先建好目录
ssh root@SERVER_IP "mkdir -p /var/www/iron-horse"

# 上传运行时文件（在项目根目录用 Windows PowerShell 执行）
$stage = Join-Path $env:TEMP 'iron-horse-upload'
if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory -Path $stage | Out-Null
Copy-Item -Path index.html,styles.css,package.json,server.mjs -Destination $stage
Copy-Item -Path src,assets,vendor -Destination $stage -Recurse
scp -r "$stage\*" root@SERVER_IP:/var/www/iron-horse/
```

如果云主机登录用户是 `ubuntu` 而不是 `root`，把上面的 `root@SERVER_IP` 换成 `ubuntu@SERVER_IP`；服务器上的目录先 `sudo mkdir -p /var/www/iron-horse && sudo chown -R ubuntu:ubuntu /var/www/iron-horse`。

## 3. 配置 Nginx

服务器上执行：

```bash
sudo apt-get update
sudo apt-get install -y nginx
sudo chown -R www-data:www-data /var/www/iron-horse

# 在本机项目根目录上传 Nginx 配置：
scp deploy/nginx.conf root@SERVER_IP:/tmp/iron-horse.nginx.conf

# 在服务器上启用：
sudo cp /tmp/iron-horse.nginx.conf /etc/nginx/sites-available/iron-horse
# 替换成真实域名；只用 IP 访问时，把 server_name 改成 _
sudo sed -i 's/GAME_DOMAIN/YOUR_DOMAIN_OR_IP/' /etc/nginx/sites-available/iron-horse
sudo ln -sf /etc/nginx/sites-available/iron-horse /etc/nginx/sites-enabled/iron-horse
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t
sudo systemctl reload nginx
```

打开云服务器安全组 / 防火墙的 **80** 和 **443** 端口：

```bash
sudo ufw allow 'Nginx Full'   # 如果系统启用了 ufw；没启用可跳过
```

## 4. 配置 HTTPS

正式上线建议使用域名 + HTTPS，浏览器在面试音频解锁、指针锁定等能力上更稳定：

```bash
sudo apt-get install -y certbot python3-certbot-nginx
sudo certbot --nginx -d GAME_DOMAIN --redirect
```

DNS 解析生效后执行；证书会自动续期。`deploy/nginx.conf` 里的 `GAME_DOMAIN` 需要提前换成真实域名，再执行 certbot。
如果先用 IP 做了验证，后面绑定域名时，需要把 `server_name` 改成域名再执行 certbot。

## 5. 验证

```bash
curl -I https://GAME_DOMAIN/
curl -I https://GAME_DOMAIN/assets/v3gs/scene.sog
```

预期：

- `/` 返回 `200`，`Content-Type: text/html; charset=utf-8`，`Cache-Control: no-cache`；
- `/assets/v3gs/scene.sog` 返回 `200`，`Content-Type: application/octet-stream`，缓存 7 天；
- 浏览器打开首页，首次点击后大厅音乐响起；开始游戏、进入校园、打开 3D 全图，控制台没有红色报错。

## 6. 不经过 Nginx，直接用 Node 启动

先安装 Node.js 18+（推荐 20 LTS），上传 `package.json` 和 `server.mjs` 后：

```bash
cd /var/www/iron-horse
PORT=8787 node server.mjs
```

`server.mjs` 默认监听 `0.0.0.0`，所以安全组放行 8787 后可直接访问 `http://SERVER_IP:8787/`。它已经支持：

- `HOST` / `PORT` 环境变量；
- `.glb` / `.gltf` / `.bin` / `.sog` / `.wasm` 的 MIME；
- 图片与模型 7 天缓存，HTML / JS / CSS 不缓存。

直接跑 Node 时大文件会整份读入内存，多人同时加载 3DGS 资源时内存和并发不如 Nginx；正式展示优先用上面的 Nginx 方案。用 Nginx 托管时可以完全不启动 Node。

## 7. 更新与注意

- 更新游戏时重新上传 `index.html`、`styles.css`、`src/`；改动资源再补传 `assets/`。项目没有构建步骤。
- HTML / JS / CSS 已设为不缓存，但 `/assets/` 和 `/vendor/` 有 1–7 天浏览器缓存；替换同名大文件后，浏览器需要强刷或换文件名。
- 如果云服务器带宽只有 1–2Mbps，首次进入和 3DGS 实景会明显偏慢；建议至少 5Mbps，10Mbps 以上体验更稳。
- 所有存档、音量、难度和按键设置都在浏览器 `localStorage` 中，不在服务器上；不同设备、不同域的存档互相独立。
- 不要把 `.git/` 或 `docs/` 放进网站根目录；本项目只上传第 1 节列出的运行时文件即可。
