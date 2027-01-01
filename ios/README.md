# Nong Planner · iOS / iPadOS v0.9.1（构建 6）

以 iPad Pro 2024 为主要适配设备，最低系统版本为 17。已在 iPad Pro 11 英寸 M4 模拟器验证。没有在 iPhone 或实体 Apple Pencil 上复测本次发布包。

## 选择安装方式

打开 [v0.9.1 下载页](https://github.com/lexie825828/NONG_planner/releases/tag/v0.9.1)。

- **Swift Playgrounds** 用户下载文件名以 iPad-Playground.zip 结尾的工程，在「文件」中新建文件夹解压，用 Swift Playgrounds 打开 NongPlanner.swiftpm 并点运行。预览模式不保存笔迹。
- **独立 App** 用户下载文件名以 unsigned.ipa 结尾的安装包，用自己的签名工具和 Apple 签名身份完成签名后安装。该文件不能直接点开安装。
- **Mac 开发者** 可以用 Xcode 打开本目录的 NongPlanner.xcodeproj，在 Signing & Capabilities 中设置自己的开发团队和应用标识，再选择设备运行。

## 升级与备份

1. 先从旧版「设置与同步 → 数据与备份」导出普通计划，再从「手写本 → 导出手写备份」单独导出 Nong-Ink 文件，存到应用或工程以外的位置。
2. 覆盖安装请使用原来的签名身份与应用标识。若要求卸载，请先停止。Playgrounds 用户请保留旧工程。
3. 若新空间为空，先核对应用身份和备份，恢复普通计划与手写备份，再连接原有同步空间。原始笔迹不进入 WebDAV、局域网或普通计划备份。确认整理后的文字可同步。

## 手写与听写

- 钢笔的细、中、粗默认为 1.5、2.4、3.6 pt。[PenSettings](NongPlanner.swiftpm/PenEngine.swift) 集中定义坐标、速度、压力、粗细平滑系数与收尾范围。修改后需重新构建。
- 聊天输入区点「听写」，按需授权麦克风和语音识别。仅使用本机普通话识别，最长 55 秒。设备没有相应资源时可改用键盘听写。

## 构建和测试

仓库已包含离线资源。仅修改 Swift 可直接编译。修改共享前端后，请在仓库根目录用 Node.js 22 或更高版本执行以下命令，并一起提交生成的 Web 文件和 PlannerPage.swift。

```sh
npm install --no-save esbuild sharp
node ios/build-web.mjs
```

可在自己的仓库启用 [iPad 模拟器工作流](../.github/workflows/ios-simulator.yml)，手动运行以测试并生成未签名 IPA。需要可用的 macOS Actions 额度。[测试说明](../docs/TESTING.md)
