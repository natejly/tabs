// swift-tools-version:5.10
import PackageDescription

let package = Package(
    name: "TabsKit",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [.library(name: "TabsKit", targets: ["TabsKit"])],
    targets: [
        .target(name: "TabsKit", resources: [.copy("Resources/term"), .copy("Resources/katex")]),
        .testTarget(name: "TabsKitTests", dependencies: ["TabsKit"]),
    ],
    swiftLanguageVersions: [.v5]
)
