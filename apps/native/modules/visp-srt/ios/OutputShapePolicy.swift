/// The stream shape chosen on an open hinge device. `.auto` follows how the
/// cameras are held; the others force 9:16 or 16:9 whatever the hold.
enum OutputShape: String, Sendable {
  case auto, portrait, landscape
}

enum OutputShapePolicy {
  /// The size of the mixer screen and of the encoded stream.
  /// `width` and `height` are the configured landscape size (for example 1920 and 1080).
  /// Without a hinge, or on `.auto`, the orientation alone decides.
  static func screenSize(
    width: Int, height: Int,
    orientation: OutputOrientation, shape: OutputShape, hinged: Bool
  ) -> (width: Int, height: Int) {
    let landscape: Bool
    switch (hinged, shape) {
    case (true, .portrait): landscape = false
    case (true, .landscape): landscape = true
    default: landscape = isLandscape(orientation)
    }
    return landscape ? (width, height) : (height, width)
  }

  /// True when the screen's shape differs from the camera frame's, so the
  /// screen has to crop the camera frame to fill.
  static func cropsCapture(
    orientation: OutputOrientation, shape: OutputShape, hinged: Bool
  ) -> Bool {
    guard hinged, shape != .auto else {
      return false
    }
    return (shape == .landscape) != isLandscape(orientation)
  }

  private static func isLandscape(_ orientation: OutputOrientation) -> Bool {
    orientation == .landscapeLeft || orientation == .landscapeRight
  }
}
