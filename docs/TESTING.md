# 测试与验证

## v0.9.1 · 发布校验

- 2027-01-01 在待发布目录运行 51 项核心回归测试，全部通过。WebKit 离线包通过 42 项布局检查，另验证听写草稿、模拟 WebDAV 限流、手写文字确认和局域网同步。
- Android 原始验收使用 Android 16（API 36）模拟器，覆盖 0.9.0 升级、本地备份、模拟云盘进度与限流、正式包安装和冷启动。发布前再次验证 APK v2/v3 签名及与 v0.7.0 相同的证书。27 个 Web 文件与构建时的本机源码逐字节一致。后续共享前端为 iPad 更新了三个文件，复查原 APK 请使用下方 Android 源码提交，注意 Git 会规范化换行符。
- iPad Pro 11 英寸 M4 模拟器验证独立 App 与 Playgrounds 工程的启动、保存、重启和预览。另用触控自动化测试拖动、点按、撤销和重做。压力与语音使用模拟输入，未验证实体 Apple Pencil 手感与麦克风识别准确率。发布工程与通过模拟器测试的源码一致。
- 复跑 WebKit 检查请先创建 tmp 目录，安装 Playwright 及 WebKit 浏览器，设置环境变量 EMBEDDED=1，依次执行 node tests/ios-webkit.mjs 和 node tests/ink-webkit.mjs。模拟器测试请使用独立的 GitHub 托管 macOS 环境。

[Android 构建时源码](https://github.com/lexie825828/NONG_planner/tree/c5ee92645bd8e9cae02cbde1caae6f3aa58ed23f) · [iPad 构建时源码](https://github.com/lexie825828/NONG_planner/tree/1d71216cce36788b653d9bb10db6dda87ea848da/ios) · [iPad 模拟器测试](https://github.com/lexie825828/NONG_planner/actions/runs/52238821078)

## 旧版验证范围

实际 Android 测试在 Windows 本机 Android Emulator 37.2.12、Android 16 / API 36、AOSP WebView 133 上完成。覆盖原生存储、图片选择、文件导出、离线重开、系统日历、循环通知、AI 草稿确认、格式补全与旧回复恢复、周计划滚动保持和主题重启保留。正式 APK 覆盖安装后，导出记录与升级前完整数据逐项比较相同，未开启调试标记。OPPO ColorOS / Google WebView 155 环境未直接复测。

## 20261026 · 0.7.0 验证

- 右下角不显示历史未处理数量，原草稿保留。
- 全部/部分选择、批量内编辑、习惯/日记混合写入、取消/空选择不写入。
- 缺类型/日期整批不保存；修正后一起成功；未选建议和旧回复保持原状。
- 卡片回显实际写入内容；重复确认、过期更新、减少动态效果偏好验证通过。
- 原始正式包升级于2026-10-26 23:35:40（北京时间）核对完成；全部记录与升级前相同，未开启调试。
- 2026-12-08未重新构建原始APK，核对全部23个打包前端文件与源码逐字节一致，保留原发布签名。

## 20261023 · 0.6.0 新增验证

- 真实触摸短按约240ms拖动卡片，另有上下移动与恢复默认；强制退出重开保留排序。
- 中长期主列表与短期折叠、上级目标关联、拆解后仍显示在周计划；原记录ID、执行日期和DDL独立保存。
- 月历日程/截止标记、切月、选日跳转；跨日检查触发每日金句更新，同日保持一致。
- 鹅黄/清新绿一键应用与分层混搭，Android 原生主题重开保留。
- 进度条实际像素宽度与完成比例一致，0%正确；页面安全策略保持。
- 正式 APK versionCode 10 / versionName 0.6.0，同签名覆盖升级，所有记录和布局设置逐项比较一致；未开启调试，无 AndroidRuntime 崩溃。
- 本次未重复原生后台通知专项，相关原生调度代码未修改。真实 OPPO 设备、真实模型返回仍需使用者配置后验证。

截图及数据使用模拟器的合成测试记录，不包含个人记录或模型密钥。公开仓库不附本机完整备份、原始聊天与私人参考文件。

## 核心测试

需要 Node.js 22+：

```sh
npm test
```

核心测试使用临时数据和本地模拟模型，不消费真实 API 额度。API 测试使用 24173 / 24175 端口，请先确保未被占用。

## 浏览器 UI

测试脚本使用 Playwright 与 Edge，可在本机安装开发依赖：

```sh
npm install --no-save playwright
npm run test:ui
npm run test:chat-ui
```

默认使用 msedge；如果使用其他浏览器，请设置 `BROWSER_CHANNEL`，并安装对应浏览器。测试使用独立临时数据，不应指向自己的真实记录。

## Android 模拟器

使用 `android/download-emulator.ps1` 和 `android/prepare-emulator.ps1` 之前，请检查文件中的 Google 工具版本和下载信息，准备 platform-tools；也可以自行安装 Android Studio 官方模拟器。

模拟器脚本使用项目内 `.android-tools/sdk` 和 `.android-tools/avd`，默认设备为 Android 16 的 NongPlanner_API36。

```powershell
pwsh -File android/build.ps1 -EmulatorTest
pwsh -File android/start-emulator.ps1
```

安装生成的 emulator-test APK 后运行：

```sh
node tests/android-emulator-070.mjs
```

脚本只允许 emulator-* 设备，使用真实 Java 原生 API 与 Windows 本机模拟模型服务。历史验收脚本保留了对应版本 / 测试日期的假设，不保证在任意日期、已重复填充数据的模拟器上无改动通过。正式版 APK 不开启 WebView 调试；emulator-test 包只供本地测试，不作为公共安装包发布。
