// Draws the Home Screen icon: a paper plane in a blue message bubble.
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

  let bubble = CGMutablePath()
  bubble.move(to:CGPoint(x:100,y:22))
  bubble.addCurve(to:CGPoint(x:14,y:98),control1:CGPoint(x:49,y:22),control2:CGPoint(x:14,y:55))
  bubble.addCurve(to:CGPoint(x:45,y:156),control1:CGPoint(x:14,y:122),control2:CGPoint(x:24,y:140))
  bubble.addLine(to:CGPoint(x:40,y:183))
  bubble.addLine(to:CGPoint(x:75,y:170))
  bubble.addQuadCurve(to:CGPoint(x:100,y:174),control:CGPoint(x:87,y:174))
  bubble.addCurve(to:CGPoint(x:186,y:98),control1:CGPoint(x:149,y:174),control2:CGPoint(x:186,y:142))
  bubble.addCurve(to:CGPoint(x:100,y:22),control1:CGPoint(x:186,y:54),control2:CGPoint(x:149,y:22))
  bubble.closeSubpath()
  ctx.addPath(bubble)
  ctx.clip()
  let fill = CGGradient(colorsSpace: rgb, colors: [color(0x38C9FF), color(0x2278F2), color(0x5653EE)] as CFArray, locations:[0,0.55,1])!
  ctx.drawLinearGradient(fill, start:CGPoint(x:14,y:22), end:CGPoint(x:170,y:183), options:[.drawsBeforeStartLocation,.drawsAfterEndLocation])
  ctx.move(to:CGPoint(x:50,y:96))
  for (x,y) in [(155,57),(118,144),(96,114),(136,75),(84,107)] { ctx.addLine(to:CGPoint(x:x,y:y)) }
  ctx.closePath()
  ctx.setFillColor(color(0xffffff))
  ctx.setStrokeColor(color(0xffffff))
  ctx.setLineJoin(.round)
  ctx.setLineWidth(5)
  ctx.drawPath(using:.fillStroke)
  return NSBitmapImageRep(cgImage: ctx.makeImage()!).representation(using: .png, properties: [:])!
}

let dir = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "web"
for size in CommandLine.arguments.count > 2 ? [16,32,64,128,256,512,1024] : [180, 512] { try! icon(size).write(to: URL(fileURLWithPath: "\(dir)/icon-\(size).png")) }
