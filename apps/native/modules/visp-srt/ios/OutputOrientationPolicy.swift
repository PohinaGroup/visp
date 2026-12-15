/// The resolved orientation of the encoded output. Values name the output
/// orientation itself (the same meaning as `AVCaptureVideoOrientation`), not
/// UIKit's interface or device orientation; callers map those before calling.
enum OutputOrientation: Equatable {
  case portrait, portraitUpsideDown, landscapeLeft, landscapeRight
}

extension OutputOrientation {
  /// Maps a rotation coordinator's `videoRotationAngleForHorizonLevelCapture`
  /// (degrees from the sensor's native landscape) to the matching connection
  /// orientation: 0 -> .landscapeRight, 90 -> .portrait, 180 -> .landscapeLeft,
  /// 270 -> .portraitUpsideDown. Any other value, or a non-finite one, -> nil.
  init?(horizonLevelAngle: Double) {
    switch horizonLevelAngle {
    case 0: self = .landscapeRight
    case 90: self = .portrait
    case 180: self = .landscapeLeft
    case 270: self = .portraitUpsideDown
    default: return nil
    }
  }
}

enum OutputOrientationPolicy {
  /// Without a hinge the interface orientation wins only while it agrees with
  /// the view's shape; a landscape-shaped view overrides a portrait interface,
  /// because after `lockAsync` the layout can update before UIDevice notifications fire.
  /// On a hinge device the interface orientation of the inner display says
  /// nothing about how the cameras are held, so the camera's own reading wins
  /// when there is one. Without it a known interface orientation wins, because
  /// the view lives in a pane whose shape is unrelated to how the phone is held.
  static func resolve(
    interface: OutputOrientation?,
    boundsLandscape: Bool,
    boundsPortrait: Bool,
    device: OutputOrientation?,
    camera: OutputOrientation?,
    hinged: Bool
  ) -> OutputOrientation {
    if hinged, let camera {
      return camera
    }
    if let interface {
      if hinged {
        return interface
      }
      let interfaceLandscape = interface == .landscapeLeft || interface == .landscapeRight
      if !boundsLandscape || interfaceLandscape {
        return interface
      }
    }
    if boundsLandscape {
      return .landscapeRight
    }
    if boundsPortrait {
      return .portrait
    }
    return device ?? .portrait
  }
}
