# 构建 CocoDot v1.2.0

从对应版本的源码构建。Web 前端使用 Node.js 24 或更高版本和 npm。后端使用 uv 和 Python 3.12–3.14。Android 还需要 JDK 21、Android SDK Platform 37 和本仓库的 Gradle Wrapper。

## Web 与后端

在仓库根目录运行以下命令。

```sh
npm ci --prefix frontend
npm run build --prefix frontend
uv sync --locked
```

前端产物在 `frontend/dist/`，包含 `legal/`、本地开放字体和地球贴图致谢。联调、Mock 数据和同源部署配置见 [README](README.md)。生产部署使用各实例自己的环境配置和凭证。

### 本机可选 HEIC / HEIF 解码

v1.2.0 后端的默认安装包含 JPEG、PNG、WebP 和 AVIF 解码。需要在自管环境开启 HEIC / HEIF 时，从仓库根目录执行以下任一命令。

```sh
uv sync --extra heif
pip install ".[heif]"
```

`pillow-heif` 源码为 BSD-3-Clause，官方 PyPI 二进制 wheel 随附的许可声明因内含库而标为 GPLv2。CocoDot 发行包不发布捆绑该官方 wheel 的 Docker 镜像或后端二进制包。

## Android 便利版

从仓库根目录运行以下命令构建 Debug APK。

```sh
cd frontend
npm ci
npm run cap:sync
cd android
./gradlew :app:assembleDebug
```

Windows PowerShell 使用 `.\gradlew.bat :app:assembleDebug`。构建产物位于 `frontend/android/app/build/outputs/apk/debug/`。发布构建将任务换成 `:app:assembleRelease`，并通过 Android 签名工具使用发布者自己管理的签名。覆盖已有安装需要匹配其已安装的应用 ID 与签名，并满足 Android 的版本升级规则。

`cap:sync` 将前端静态资源放进 Android 包，许可文件应位于 APK 的 `assets/public/legal/`。Android 便利版包含专有 Google Play Services 客户端库，见 [额外权限](ADDITIONAL_PERMISSION.md)和[第三方声明](THIRD_PARTY_NOTICES.md)。
