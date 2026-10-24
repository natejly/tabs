// swift-tools-version: 6.0
import PackageDescription

let package = Package(
  name: "boathouse-notch",
  platforms: [.macOS(.v13)],
  products: [.executable(name: "boathouse-notch", targets: ["boathouse-notch"])],
  dependencies: [
    .package(url: "https://github.com/MrKai77/DynamicNotchKit.git", from: "1.1.0"),
  ],
  targets: [
    .executableTarget(name: "boathouse-notch", dependencies: ["DynamicNotchKit"]),
  ]
)
