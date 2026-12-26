// swift-tools-version: 5.9
import PackageDescription
import AppleProductTypes

let package = Package(
    name: "NongPlanner",
    platforms: [.iOS("17.0")],
    products: [
        .iOSApplication(
            name: "Nong Planner",
            targets: ["AppModule"],
            bundleIdentifier: "com.lexie825828.nongplanner",
            displayVersion: "0.7.0",
            bundleVersion: "1",
            appIcon: .asset("AppIcon"),
            supportedDeviceFamilies: [.pad, .phone],
            supportedInterfaceOrientations: [
                .portrait, .landscapeLeft, .landscapeRight, .portraitUpsideDown(.when(deviceFamilies: [.pad]))
            ],
            additionalInfoPlistContentFilePath: "Permissions.plist"
        )
    ],
    targets: [
        .executableTarget(
            name: "AppModule",
            path: ".",
            exclude: ["Permissions.plist"],
            resources: [.copy("Web"), .process("Assets.xcassets"), .copy("PrivacyInfo.xcprivacy")]
        )
    ]
)
