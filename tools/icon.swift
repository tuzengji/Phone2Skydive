// Draws the Home Screen icon: a lit blue cloud with a navy pointer on pale air.
// Usage: swift tools/icon.swift web
import AppKit

func icon(_ size: Int) -> Data {
  let s = CGFloat(size), u = s / 200  // the artwork is laid out on a 200-unit square
  let rgb = CGColorSpaceCreateDeviceRGB()
  let ctx = CGContext(
    data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: 0, space: rgb,
    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
  func color(_ hex: UInt32, _ a: CGFloat = 1) -> CGColor {
    CGColor(red: CGFloat(hex >> 16 & 255) / 255, green: CGFloat(hex >> 8 & 255) / 255, blue: CGFloat(hex & 255) / 255, alpha: a)
  }
  ctx.translateBy(x: 0, y: s)
  ctx.scaleBy(x: u, y: -u)  // y grows downward, like the SVG in the page

  let tile = CGGradient(colorsSpace: rgb, colors: [color(0xF6F7FE), color(0xE3E8F9)] as CFArray, locations: [0, 1])!
  ctx.drawLinearGradient(tile, start: .zero, end: CGPoint(x: 0, y: 200), options: [])

  // The cloud sits a little smaller than in the page so iOS's corner mask clears it.
  ctx.translateBy(x: 100, y: 100)
  ctx.scaleBy(x: 0.8, y: 0.8)
  ctx.translateBy(x: -100, y: -100)
  let lobes: [(CGFloat, CGFloat, CGFloat)] = [
    (100, 100, 50), (100, 56, 33), (134.4, 72.6, 33), (142.9, 109.8, 33), (119.1, 139.6, 33),
    (80.9, 139.6, 33), (57.1, 109.8, 33), (65.6, 72.6, 33),
  ]
  let cloud = CGMutablePath()
  for (x, y, r) in lobes { cloud.addEllipse(in: CGRect(x: x - r, y: y - r, width: 2 * r, height: 2 * r)) }
  ctx.saveGState()
  ctx.setShadow(offset: CGSize(width: 0, height: -8 * u), blur: 22 * u, color: color(0x2B6BEB, 0.45))
  ctx.addPath(cloud)
  ctx.setFillColor(color(0x3D9FF7))
  ctx.fillPath(using: .winding)
  ctx.restoreGState()
  ctx.saveGState()
  ctx.addPath(cloud)
  ctx.clip(using: .winding)
  let fill = CGGradient(
    colorsSpace: rgb, colors: [color(0x2B6BEB), color(0x3D9FF7), color(0x8EDDFC), color(0xDDF6FF)] as CFArray,
    locations: [0, 0.42, 0.78, 1])!
  ctx.drawRadialGradient(fill, startCenter: CGPoint(x: 100, y: 102), startRadius: 0, endCenter: CGPoint(x: 100, y: 102), endRadius: 92, options: [.drawsAfterEndLocation])
  let core = CGGradient(colorsSpace: rgb, colors: [color(0x5A4BEA, 0.8), color(0x5A4BEA, 0)] as CFArray, locations: [0, 1])!
  ctx.drawRadialGradient(core, startCenter: CGPoint(x: 114, y: 130), startRadius: 0, endCenter: CGPoint(x: 114, y: 130), endRadius: 44, options: [])
  ctx.restoreGState()

  ctx.move(to: CGPoint(x: 80, y: 77))
  ctx.addLine(to: CGPoint(x: 131, y: 96))
  ctx.addLine(to: CGPoint(x: 98, y: 132))
  ctx.closePath()
  ctx.setFillColor(color(0x0A2540))
  ctx.setStrokeColor(color(0x0A2540))
  ctx.setLineWidth(11)
  ctx.setLineJoin(.round)
  ctx.drawPath(using: .fillStroke)

  return NSBitmapImageRep(cgImage: ctx.makeImage()!).representation(using: .png, properties: [:])!
}

let dir = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "web"
for size in [180, 512] { try! icon(size).write(to: URL(fileURLWithPath: "\(dir)/icon-\(size).png")) }
