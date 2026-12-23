/// The resolved orientation of the encoded output. Values name the output
/// orientation itself (the same meaning as `AVCaptureVideoOrientation`), not
/// UIKit's interface or device orientation; callers map those before calling.
enum OutputOrientation: Equatable {
  case portrait, portraitUpsideDown, landscapeLeft, landscapeRight
}

/// For one camera, the rotation in degrees from its native sensor orientation
/// that makes its output upright for each orientation, as
/// `AVCaptureDevice.RotationCoordinator.videoRotationAngleRelative(toDeviceOrientation:)`
/// reports it (iOS 27+). The values differ between cameras.
struct CameraUprightAngles: Equatable {
  var portrait: Double
  var portraitUpsideDown: Double
  var landscapeLeft: Double
  var landscapeRight: Double

  /// A camera mounted the usual iPhone way: upright in landscapeRight unrotated.
  static let standard = CameraUprightAngles(
    portrait: 90, portraitUpsideDown: 270, landscapeLeft: 180, landscapeRight: 0
  )
}

extension OutputOrientation {
  /// Maps a rotation coordinator's `videoRotationAngleForHorizonLevelCapture`
  /// with the fixed table of a standard camera: 0 -> .landscapeRight,
  /// 90 -> .portrait, 180 -> .landscapeLeft, 270 -> .portraitUpsideDown.
  /// Any other value, or a non-finite one, -> nil.
  init?(horizonLevelAngle: Double) {
    self.init(horizonLevelAngle: horizonLevelAngle, uprightAngles: .standard)
  }

  /// The orientation for which this camera needs exactly the horizon-level
  /// rotation, so the connection's orientation rotates its frames level.
  /// Nil for a horizon angle other than 0, 90, 180 or 270, and when no
  /// orientation or more than one has that angle.
  init?(horizonLevelAngle: Double, uprightAngles: CameraUprightAngles) {
    guard [0, 90, 180, 270].contains(horizonLevelAngle) else {
      return nil
    }
    let candidates: [(OutputOrientation, Double)] = [
      (.portrait, uprightAngles.portrait),
      (.portraitUpsideDown, uprightAngles.portraitUpsideDown),
      (.landscapeLeft, uprightAngles.landscapeLeft),
      (.landscapeRight, uprightAngles.landscapeRight),
    ]
    let matches = candidates.filter { $0.1 == horizonLevelAngle }
    guard matches.count == 1 else {
      return nil
    }
    self = matches[0].0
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
