// Rewrites PNG screenshots in place without an alpha channel: App Store
// Connect refuses screenshots with one, and simulator screenshots carry it.
//
// Usage: swift ios/scripts/flatten-png.swift <file.png>...
import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

func fail(_ message: String) -> Never {
  FileHandle.standardError.write(Data((message + "\n").utf8))
  exit(1)
}

for path in CommandLine.arguments.dropFirst() {
  let url = URL(fileURLWithPath: path) as CFURL
  guard let source = CGImageSourceCreateWithURL(url, nil),
    let image = CGImageSourceCreateImageAtIndex(source, 0, nil)
  else { fail("cannot read \(path)") }
  let space = image.colorSpace ?? CGColorSpace(name: CGColorSpace.sRGB)!
  guard
    let context = CGContext(
      data: nil, width: image.width, height: image.height, bitsPerComponent: 8,
      bytesPerRow: 0, space: space,
      bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
  else { fail("cannot draw \(path)") }
  context.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
  guard let flat = context.makeImage(),
    let destination = CGImageDestinationCreateWithURL(
      url, UTType.png.identifier as CFString, 1, nil)
  else { fail("cannot write \(path)") }
  CGImageDestinationAddImage(destination, flat, nil)
  guard CGImageDestinationFinalize(destination) else { fail("cannot write \(path)") }
}
