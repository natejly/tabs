// swift-tools-version:5.10
import PackageDescription

let package = Package(
    name: "BoathouseKit",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [.library(name: "BoathouseKit", targets: ["BoathouseKit"])],
    targets: [
        .target(name: "BoathouseKit", resources: [.copy("Resources/term"), .copy("Resources/katex")]),
        .testTarget(name: "BoathouseKitTests", dependencies: ["BoathouseKit"]),
    ],
    swiftLanguageVersions: [.v5]
)
