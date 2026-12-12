# CocoDot 安卓真机调试交接

接手日期：2026-12-11。只在 `mobile-device-dev` 分支继续。**从原版覆盖安装和真机基线开始，基线测完才改搜索框。** 保持现有 React、Vite、TypeScript 和 Capacitor Android 项目结构。

## 手机端已完成

- 原版源码 `d013c02` 未改动。`npm ci`、`npm run cap:sync` 和 `:app:assembleDebug` 均成功，APK 中的前端资源与 `dist` 一致，Android 15（API 35）验签通过。
- 基线 Debug 版本为 `1.1.0`（`versionCode=2`），应用 ID 为 `dev.yoruandakari.urbexroute`。可用下文的命令从源码重建并验签。
- 本轮新包**未安装，也没有真机测量结果**。旧版和用户数据原样保留。用户已报告 ADB 在运行，接手时请从电脑确认目标手机出现在 `adb devices -l` 中，状态为 `device`。

## 电脑端接手

1. 拉取 `mobile-device-dev`。确认基线仍使用 `d013c02` 的应用源码（交接提交只含文档）。可用手机上的已验签 APK，也可在电脑重编原版。按仓库配置使用 JDK 21、Android SDK 37 和 Gradle Wrapper 9.8.2（AGP 9.4.1）；手机端的 ARM64 工具替换不用搬到电脑上。Windows 从仓库根目录执行：

   ```powershell
   cd frontend
   npm ci
   npm run cap:sync
   cd android
   .\gradlew.bat :app:assembleDebug
   ```

   各步成功再继续。APK 位于 `frontend/android/app/build/outputs/apk/debug/app-debug.apk`。
2. **先核对版本号和签名，再覆盖安装。** 手机上这一份用新生成的本机 Debug 签名，尚未确认与旧版匹配。可用 `adb shell pm path dev.yoruandakari.urbexroute` 定位旧版的 `base.apk`，拉取该 APK 后用 `apksigner verify --print-certs` 与待装包比较签名证书，并确认版本号兼容。能原地更新才执行 `adb install -r <APK>`；不匹配时停下来确认旧版签名来源，保留已安装应用及其数据。不卸载、不清数据、不把签名密钥入库。
3. **采原版基线。** 确认启动的是刚装好的原版包。记录静置发热和卡顿、首页底部面板拖动、地图移动、搜索框玻璃外观，以及 WebView／Chromium／Capacitor／GPU 相关 Logcat。设置页单独记下是否能打开、显示完整、滚动和退出，保留复现时的截图与日志，不在性能提交中修它。旧版或桌面浏览器不替代真机基线。

## 基线测完后：只改搜索框 `live`

在 `frontend/src/components/mobile/MobileHomeSheet.tsx` 的 `am-search-pill` 内（`d013c02` 第 1032 行），把 `<LiquidGlassLayer tier="prism" live satelliteVeil={isCollapsed || isMoving} />` 的 `live` 改成 `live={false}`。组件默认 `live = true`，只删属性不会关闭。保留 `tier`、`satelliteVeil`、玻璃视觉和其他页面；不改其他实例、组件默认值或性能变量。

用同一配置重编并覆盖安装实验包，在同一真机和尽量一致的场景、温度条件下对照静置发热、底部面板拖动、地图移动、搜索框玻璃是否退化，并复查设置页异常是否仍在。分别记录基线和实验的结果；只以真机表现判断是否保留这项改动。
