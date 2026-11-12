// `boathouse-notch --render <fixture.json> --out <dir>`: draws the collapsed and expanded views to PNG and exits.
// No panel is created, so nothing appears on screen. The live window is hidden from screenshots, so this is how the look is checked.
import AppKit
import NotchCore
import SwiftUI

private struct BottomRounded: Shape {
  var r: CGFloat
  func path(in rect: CGRect) -> Path {
    var p = Path()
    p.move(to: CGPoint(x: rect.minX, y: rect.minY))
    p.addLine(to: CGPoint(x: rect.maxX, y: rect.minY))
    p.addLine(to: CGPoint(x: rect.maxX, y: rect.maxY - r))
    p.addQuadCurve(to: CGPoint(x: rect.maxX - r, y: rect.maxY), control: CGPoint(x: rect.maxX, y: rect.maxY))
    p.addLine(to: CGPoint(x: rect.minX + r, y: rect.maxY))
    p.addQuadCurve(to: CGPoint(x: rect.minX, y: rect.maxY - r), control: CGPoint(x: rect.minX, y: rect.maxY))
    p.closeSubpath()
    return p
  }
}

private struct CollapsedScene: View {
  @ObservedObject var model: NotchModel
  var notch: CGSize
  var light: Bool
  var body: some View {
    let l = EarLayout.leftWidth(model.crew, voice: model.voice), r = EarLayout.rightWidth(model.indicator)
    let width = l + r + NotchGeometry.earInset * 2 + notch.width + NotchGeometry.compactPad * 2
    ZStack(alignment: .top) {
      (light ? Color(red: 0.91, green: 0.91, blue: 0.93) : Color(red: 0.16, green: 0.16, blue: 0.18))
      HStack(spacing: 0) {
        CrewEar(model: model).padding(.leading, NotchGeometry.earInset).padding(.top, 4).padding(.bottom, 8)
        Spacer().frame(width: notch.width)
        StatusEar(model: model).padding(.trailing, NotchGeometry.earInset).padding(.top, 4).padding(.bottom, 8)
      }
      .frame(height: notch.height)
      .padding(.horizontal, NotchGeometry.compactPad)
      .background(BottomRounded(r: 14).fill(.black))
    }
    .frame(width: width + 48, height: notch.height + 16, alignment: .top)
    .environment(\.colorScheme, .dark)
  }
}

private struct ExpandedScene: View {
  @ObservedObject var model: NotchModel
  var notch: CGSize
  var body: some View {
    VStack(spacing: 0) {
      Color.clear.frame(height: notch.height)
      ExpandedBody(model: model).padding(.horizontal, NotchGeometry.bottomInset).padding(.bottom, NotchGeometry.bottomInset)
    }
    .frame(minWidth: notch.width)
    .padding(.horizontal, NotchGeometry.expandedPad)
    .background(BottomRounded(r: 20).fill(.black))
    .fixedSize()
    .padding(.horizontal, 24)
    .padding(.bottom, 16)
    .background(Color(red: 0.16, green: 0.16, blue: 0.18))
    .environment(\.colorScheme, .dark)
  }
}

@MainActor
enum Render {
  static func run(fixture: String, out: String) -> Int32 {
    guard let data = FileManager.default.contents(atPath: fixture),
          let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          let stateObj = obj["state"],
          let stateData = try? JSONSerialization.data(withJSONObject: stateObj),
          let line = String(data: stateData, encoding: .utf8),
          case .state(let s)? = Wire.decode(line) else {
      FileHandle.standardError.write(Data("render: \(fixture) is not a valid v2 state fixture\n".utf8))
      return 1
    }
    let model = NotchModel()
    model.renderTime = Date(timeIntervalSince1970: ((obj["now"] as? Double) ?? 1_700_000_134_000) / 1000)
    model.renderHover = obj["hoverStop"] as? String
    model.renderAge = obj["poseAge"] as? Double
    model.reduceMotion = (obj["reduceMotion"] as? Bool) ?? false
    model.flash = obj["flash"] as? String ?? ""
    model.status = obj["status"] as? String ?? ""
    model.chat = obj["chat"] as? Bool ?? false
    model.take(s)
    model.expanded = true // so rows keep their order and the body lays out as it does open
    let name = (obj["name"] as? String) ?? URL(fileURLWithPath: fixture).deletingPathExtension().lastPathComponent
    let dir = URL(fileURLWithPath: out).appendingPathComponent(name)
    try? FileManager.default.removeItem(at: dir)
    guard model.visible else {
      print("\(name): nothing to show, nothing rendered")
      return 0
    }
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    let notch = CGSize(width: (obj["notchWidth"] as? Double).map { CGFloat($0) } ?? 200, height: 37)
    var ok = true
    for light in [false, true] {
      ok = png(CollapsedScene(model: model, notch: notch, light: light), to: dir.appendingPathComponent(light ? "collapsed-light.png" : "collapsed-dark.png")) && ok
    }
    ok = png(ExpandedScene(model: model, notch: notch), to: dir.appendingPathComponent("expanded.png")) && ok
    print("\(name): \(dir.path)")
    return ok ? 0 : 1
  }

  private static func png<V: View>(_ view: V, to url: URL) -> Bool {
    let r = ImageRenderer(content: view)
    r.scale = 3
    guard let cg = r.cgImage else { return false }
    let rep = NSBitmapImageRep(cgImage: cg)
    guard let data = rep.representation(using: .png, properties: [:]) else { return false }
    return (try? data.write(to: url)) != nil
  }
}
