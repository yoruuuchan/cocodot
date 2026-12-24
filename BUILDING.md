# 构建 CocoDot

从对应版本的源码直接构建（当前发行版本 `v1.4.0` / `versionCode 7`）。

环境要求：
- Web 前端：Node.js 24+ 和 npm
- 后端：`uv` 和 Python 3.12–3.14
- Android：JDK 21、Android SDK Platform 37 和仓库自带的 Gradle Wrapper

## Web 和后端

在仓库根目录执行：

```sh
npm ci --prefix frontend
npm run build --prefix frontend
uv sync --locked
```

前端构建产物输出在 `frontend/dist/`，里面包含 `legal/`、本地开放字体和地球贴图致谢。联调、Mock 数据和同源部署配置见 [README](README.md)。生产环境由部署者自行管理环境变量和凭证，不要把真实 Key 写进仓库。

### 本机可选 HEIC / HEIF 解码

后端默认安装支持 JPEG、PNG、WebP 和 AVIF 解码，不包含 `pillow-heif`。需要在自己管理的环境开启 HEIC / HEIF 解码时，在仓库根目录执行下面任一条命令：

```sh
uv sync --extra heif
pip install ".[heif]"
```

`pillow-heif` 源码本身是 BSD-3-Clause，官方 PyPI 二进制 wheel 因内含库而把随附许可声明标为 GPLv2。CocoDot 官方不发布捆绑该官方 wheel 的 Docker 镜像或后端二进制包。

## Android 双版本（`gms` 与 `foss`）

CocoDot Android 使用 `distribution` 构建维度产出两个版本，共用应用 ID `dev.yoruandakari.urbexroute`：

- `gms` 标准版（便利构建）：包含专有 Google Play Services 客户端库（用于融合定位），受 [ADDITIONAL_PERMISSION.md](ADDITIONAL_PERMISSION.md) 中的 AGPL §7 额外许可和 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) 约束。
- `foss` 纯净开源版：构建时剔除 `com.google.android.gms` 依赖并从插件注册表移除 `@capacitor/geolocation`，改走 AOSP 原生 `LocationManager`，全包纯按 `AGPL-3.0-only` 分发和再构建。

先同步前端静态资源到 Android 工程，再按目标版本跑 Gradle：

```sh
cd frontend
npm ci
npm run cap:sync
cd android
# 构建两个风味的 Debug 包
./gradlew :app:assembleDebug

# 或单独构建指定风味的 Debug / Release 包
./gradlew :app:assembleGmsDebug
./gradlew :app:assembleFossDebug
./gradlew :app:assembleGmsRelease
./gradlew :app:assembleFossRelease
```

Windows PowerShell 下把 `./gradlew` 换成 `.\gradlew.bat`（如 `.\gradlew.bat :app:assembleDebug`、`.\gradlew.bat :app:assembleGmsRelease`、`.\gradlew.bat :app:assembleFossRelease`）。

构建产物位于 `frontend/android/app/build/outputs/apk/gms/` 和 `frontend/android/app/build/outputs/apk/foss/` 下的对应 `debug/` 或 `release/` 目录。正式发布包须由发布者用自己管理的签名密钥配合 Android 签名工具签名。原地覆盖已有安装时，应用 ID 和签名证书必须与已安装版本一致，且版本号满足 Android 升级规则。

`cap:sync` 会把前端静态资源打包进 Android 工程，构建完成后许可文件应位于 APK 的 `assets/public/legal/`。
