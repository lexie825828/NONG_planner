import Foundation
import CoreGraphics
import ImageIO

// Ignore the system bars and the left navigation. A visible planner should
// contain dark text in several regions of the light main content area.
let url = URL(fileURLWithPath: CommandLine.arguments[1])
guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
      let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else {
    fatalError("Unable to decode screenshot")
}
let w = 768, h = image.height * w / image.width
var pixels = [UInt8](repeating: 0, count: w * h)
pixels.withUnsafeMutableBytes { data in
    let ctx = CGContext(data: data.baseAddress, width: w, height: h, bitsPerComponent: 8,
                        bytesPerRow: w, space: CGColorSpaceCreateDeviceGray(),
                        bitmapInfo: CGImageAlphaInfo.none.rawValue)!
    ctx.draw(image, in: CGRect(x: 0, y: 0, width: CGFloat(w), height: CGFloat(h)))
}
var text = [Int](repeating: 0, count: 6)
var paper = text
for y in (h / 20)..<(h * 95 / 100) {
    for x in (w * 15 / 100)..<(w * 98 / 100) {
        let region = (y * 3 / h) * 2 + (x * 2 / w)
        let p = pixels[y * w + x]
        if p < 185 { text[region] += 1 }
        if p > 205 { paper[region] += 1 }
    }
}
print(url.lastPathComponent, "foreground pixels", text)
guard text.filter({ $0 > 25 }).count >= 2, text.reduce(0,+) > 500, paper.allSatisfy({ $0 > 1200 }) else {
    print("Blank or obscured planner screenshot")
    exit(1)
}
