import CoreGraphics
import Testing
@testable import VispSrtPolicy

// A landscape 16:9 picture letterboxed in a 600 x 669 pane: the picture is
// 600 x 337.5, with bars of 165.75 above and below.
private let pane = CGSize(width: 600, height: 669)
private let landscape = CGSize(width: 1920, height: 1080)

@Test func aspectFillKeepsTheViewFraction() {
  let point = CGPoint(x: 0.2, y: 0.9)

  #expect(
    PreviewPointPolicy.picturePoint(
      viewPoint: point,
      viewSize: pane,
      pictureSize: landscape,
      fit: false
    ) == point
  )
}

@Test func aspectFitTakesOutTheBars() {
  let quarterDown = (165.75 + 337.5 * 0.25) / 669
  let point = PreviewPointPolicy.picturePoint(
    viewPoint: CGPoint(x: 0.5, y: quarterDown),
    viewSize: pane,
    pictureSize: landscape,
    fit: true
  )

  #expect(abs(point.x - 0.5) < 0.0001)
  #expect(abs(point.y - 0.25) < 0.0001)
}

@Test func aTapOnABarLandsOnTheNearestPictureEdge() {
  let top = PreviewPointPolicy.picturePoint(
    viewPoint: CGPoint(x: 0.3, y: 0.05),
    viewSize: pane,
    pictureSize: landscape,
    fit: true
  )
  let bottom = PreviewPointPolicy.picturePoint(
    viewPoint: CGPoint(x: 0.3, y: 0.98),
    viewSize: pane,
    pictureSize: landscape,
    fit: true
  )

  #expect(top.y == 0)
  #expect(bottom.y == 1)
  #expect(abs(top.x - 0.3) < 0.0001)
}

@Test func aPortraitPictureInAWidePaneIsPillarboxed() {
  // 9:16 in 669 x 421: the picture is 236.8125 x 421, bars of 216.09375 each side.
  let wide = CGSize(width: 669, height: 421)
  let portrait = CGSize(width: 1080, height: 1920)
  let pictureWidth = 421.0 * 1080 / 1920
  let bar = (669 - pictureWidth) / 2
  let point = PreviewPointPolicy.picturePoint(
    viewPoint: CGPoint(x: (bar + pictureWidth * 0.75) / 669, y: 0.4),
    viewSize: wide,
    pictureSize: portrait,
    fit: true
  )

  #expect(abs(point.x - 0.75) < 0.0001)
  #expect(abs(point.y - 0.4) < 0.0001)
}

@Test func anEmptySizeKeepsTheViewFraction() {
  let point = CGPoint(x: 0.4, y: 0.6)

  #expect(
    PreviewPointPolicy.picturePoint(
      viewPoint: point,
      viewSize: .zero,
      pictureSize: landscape,
      fit: true
    ) == point
  )
  #expect(
    PreviewPointPolicy.picturePoint(
      viewPoint: point,
      viewSize: pane,
      pictureSize: .zero,
      fit: true
    ) == point
  )
}
