# 发布到腾讯云 COS（静态网站）

## 一次性准备

1. **腾讯云实名并开通 COS**：控制台搜索「对象存储」，首次会提示开通（免费开通，按用量计费）。
2. **创建存储桶**：COS → 存储桶列表 → 创建存储桶
   - 名称：`stdu-ironhorse-你的APPID`（APPID 腾讯云自动拼在后面）
   - 地域：北京 / 上海（离学校近的）
   - 访问权限：**公有读私有写**
3. **建子账号密钥（不要用主账号密钥）**：控制台 → 访问管理 → 用户 → 新建子用户（编程访问）→ 授权策略 `QcloudCOSDataWriteOnly`（或只给该桶的读写）→ 记下 `SecretId` / `SecretKey`。
4. **安装 coscli**：<https://cloud.tencent.com/document/product/436/63144>（Windows 下载 exe 后把所在目录加入 PATH，或放到 `C:\Windows\System32`）。新终端里 `coscli --version` 能输出版本即成功。
5. **配置 coscli**：运行 `coscli config init`，按提示填：Mode `SecretKey`、SecretId、SecretKey、Session Token 留空、几项 true/false 全部回车、ServiceDomain 留空；然后桶名填**完整名**（如 `stdu-ironhorse-1443451627`）、Endpoint `cos.ap-beijing.myqcloud.com`、别名 `ironhorse`。
6. **关闭自动识别桶类型**（只写策略没有 HeadBucket 权限，不关会报 403）：`coscli config set --disable_auto_fetch_bucket_type true`。`coscli config show` 能看到别名即成功。

当前已发布地址：<https://stdu-ironhorse-1443451627.cos-website.ap-beijing.myqcloud.com>

## 每次发布

```powershell
# 在项目目录 D:\铁大枪战 下
pwsh tools\deploy.ps1 -Bucket ironhorse
```

脚本会：重新生成 `D:\铁大枪战-deploy` → 只上传有变化的文件 → 给 `assets/`、`vendor/` 设置 7 天缓存。

## 开启静态网站（第一次发布后做一次）

COS → 存储桶 → 基础配置 → 静态网站 → 开启
- 索引文档：`index.html`
- 错误文档：`404.html`

保存后页面显示「访问节点」，即发给同学的网址，形如
`https://stdu-ironhorse-125xxxxxxx.cos-website.ap-shanghai.myqcloud.com`。

## 费用参考

- 存储：约 0.1 元/GB/月 → 131 MB ≈ 0.02 元/月
- 外网下行流量：约 0.5 元/GB → 一次完整游玩约 130 MB，100 人次 ≈ 7 元

## 代码更新流程

改 `D:\铁大枪战` 里的代码 → `start.bat` 本地预览 → `git add -A && git commit -m "说明"` → `pwsh tools\deploy.ps1 -Bucket ironhorse`。

## 阿里云 OSS 替代方案

把「存储桶」换成「Bucket」，把 coscli 换成 `ossutil`（`ossutil config` 填 AccessKey，`ossutil sync D:\铁大枪战-deploy\ oss://bucket/`），静态页面托管在 OSS → Bucket → 基础设置 → 静态页面。
