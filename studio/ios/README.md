# Trading Hub iOS

Capacitor 9 shell around the deployed mobile page. The app does not bundle the Next.js server. It loads `https://trading-hub-iota.vercel.app/mobile`. `native-shell/` is only the offline page.

Bundle id: `com.wake.tradinghub`. Display name: Trading Hub. Deployment target: iOS 16. iPhone only, portrait and both landscapes. `DEVELOPMENT_TEAM` is intentionally unset.

Capacitor CLI 9 requires **Node.js 24 or newer**. The studio web build still runs on Node 22. Use Node 24 for the commands below.

Native alerts (local notification with sound, plus haptics) ship in the **website** bundle. Deploy this commit to Vercel before expecting them on a phone. Until then the shell still opens the live site, but that site will not call the native plugins. `/api/alerts` and `/api/mobile/notify` stay localhost-only and return 403 on the deployed host. The on-device toast and local notification do not depend on those routes.

## English

1. Install Node.js 24 or newer.
2. In the Apple Developer account, register the App ID `com.wake.tradinghub` and create an App Store Connect app with that bundle id.
3. From `studio/`:

```bash
npm i
npx cap sync ios
```

`npm run ios:sync` is the same sync. `npm run ios:open` opens the project when Xcode is installed.

4. Open `ios/App/App.xcodeproj`. Capacitor 9 uses Swift Package Manager, so there is no CocoaPods `App.xcworkspace`.
5. Select the **App** target → **Signing & Capabilities** → **Team**: your paid Apple Developer team. Leave the committed project without a team. Xcode will write the team locally when you select it.
6. Destination: **iPhone 16e** simulator. Press Run.
7. On a device: connect the iPhone, select it, Run. The first launch asks for notification permission when you turn Notifications on in the Alerts tab.
8. TestFlight: destination **Any iOS Device (arm64)** → **Product → Archive** → **Distribute App** → **App Store Connect** → **Upload**. In App Store Connect, wait for processing, add yourself as an internal tester, and install from TestFlight.

Signing errors before a team is selected are expected. Do not commit a team id, provisioning profile, or certificate.

Push alerts when the app is closed need an explicit App ID profile with the Push Notifications capability, `App.entitlements` (`aps-environment` = `development`), and the server setup in [docs/push.md](../docs/push.md). `App.entitlements.production` is not part of the target. Switch to it only for a production or TestFlight build.

Status bar: `UIStatusBarStyleLightContent` (light icons on the dark `#131722` bar). Capacitor calls this style `DARK`. The status bar does not overlay the web view. The page already pads for the home indicator with `env(safe-area-inset-bottom)`.

`NSUserNotificationsUsageDescription` is in `Info.plist`. iOS presents the system notification prompt from `UNUserNotificationCenter`; the string documents why the app asks.

## 中文

Capacitor 9 外壳，打开已部署的手机页，不把 Next.js 服务打进 App。地址是 `https://trading-hub-iota.vercel.app/mobile`。`native-shell/` 只是断网时的离线页。

Bundle id：`com.wake.tradinghub`。名称：Trading Hub。最低系统：iOS 16。仅 iPhone，竖屏和两个横屏。工程里故意不写 `DEVELOPMENT_TEAM`。

Capacitor CLI 9 需要 **Node.js 24 或更高**。网站本身仍可用 Node 22 构建。下面的命令请用 Node 24。

原生提醒（带声音的本地通知 + 触感）在**网站**包里。先把这次提交部署到 Vercel，手机上的 App 才会走到原生插件。在那之前，外壳打开的仍是线上页面，线上页面还不会调用原生插件。`/api/alerts` 和 `/api/mobile/notify` 只允许本机，部署域名上返回 403。手机上的提示条和本地通知不依赖这两个接口。

1. 安装 Node.js 24 或更高版本。
2. 在 Apple Developer 里注册 App ID `com.wake.tradinghub`，并在 App Store Connect 用同一 bundle id 建应用。
3. 在 `studio/` 目录：

```bash
npm i
npx cap sync ios
```

`npm run ios:sync` 等价于同步。装了 Xcode 时 `npm run ios:open` 会打开工程。

4. 打开 `ios/App/App.xcodeproj`。Capacitor 9 使用 Swift Package Manager，没有 CocoaPods 的 `App.xcworkspace`。
5. 选中 **App** target → **Signing & Capabilities** → **Team**，选你的付费开发者团队。不要把 Team ID 写回仓库。
6. 运行目标选 **iPhone 16e** 模拟器，然后 Run。
7. 真机：接上 iPhone，选中设备后 Run。第一次在「提醒」页打开通知时，系统会弹出通知权限。
8. TestFlight：目标选 **Any iOS Device (arm64)** → **Product → Archive** → **Distribute App** → **App Store Connect** → **Upload**。处理完成后，把自己加为内部测试员，用 TestFlight 安装。

还没选 Team 时签名失败是正常的。不要提交 Team ID、描述文件或证书。

App 关掉后仍要收到清算提醒时，必须用带 Push Notifications 的显式 App ID 描述文件，并带上 `App.entitlements`（`aps-environment` = `development`）。服务器环境变量和手动签名步骤见 [docs/push.md](../docs/push.md)。`App.entitlements.production` 没有挂到工程上，只在上架或 TestFlight 时改用。

状态栏：`UIStatusBarStyleLightContent`（深色底 `#131722` 上的浅色图标）。Capacitor 里这个样式叫 `DARK`。状态栏不盖住网页。底部 Home 指示条由页面的 `env(safe-area-inset-bottom)` 留白。

`Info.plist` 里有 `NSUserNotificationsUsageDescription`。系统通知弹窗由 `UNUserNotificationCenter` 弹出，这行字说明申请原因。
