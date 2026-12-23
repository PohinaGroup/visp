import CoreGraphics

/// Maps a tap on the preview, given as a fraction of the preview view, to a
/// fraction of the picture the view draws. The preview is a Metal view, not an
/// `AVCaptureVideoPreviewLayer`, so there is no layer conversion to lean on.
enum PreviewPointPolicy {
  /// Aspect fill keeps the view fraction as it is (the mapping the app always
  /// had). Aspect fit draws the picture letterboxed or pillarboxed, so the bars
  /// are taken out, and a tap on a bar lands on the nearest picture edge.
  static func picturePoint(
    viewPoint: CGPoint,
    viewSize: CGSize,
    pictureSize: CGSize,
    fit: Bool
  ) -> CGPoint {
    guard
      fit,
      viewSize.width > 0, viewSize.height > 0,
      pictureSize.width > 0, pictureSize.height > 0
    else {
      return viewPoint
    }
    let scale = min(viewSize.width / pictureSize.width, viewSize.height / pictureSize.height)
    let width = pictureSize.width * scale
    let height = pictureSize.height * scale
    let left = (viewSize.width - width) / 2
    let top = (viewSize.height - height) / 2
    return CGPoint(
      x: clamp((viewPoint.x * viewSize.width - left) / width),
      y: clamp((viewPoint.y * viewSize.height - top) / height)
    )
  }

  private static func clamp(_ value: CGFloat) -> CGFloat {
    min(1, max(0, value))
  }
}
