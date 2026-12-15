/// The resolved orientation of the encoded output. Values name the output
/// orientation itself (the same meaning as `AVCaptureVideoOrientation`), not
/// UIKit's interface or device orientation; callers map those before calling.
enum OutputOrientation: Equatable {
  case portrait, portraitUpsideDown, landscapeLeft, landscapeRight
}

enum OutputOrientationPolicy {
  /// Without a hinge the interface orientation wins only while it agrees with
  /// the view's shape; a landscape-shaped view overrides a portrait interface,
  /// because after `lockAsync` the layout can update before UIDevice notifications fire.
  /// On a hinge device the view lives in a pane whose shape is unrelated to how
  /// the phone is held, so a known interface orientation always wins.
  static func resolve(
    interface: OutputOrientation?,
    boundsLandscape: Bool,
    boundsPortrait: Bool,
    device: OutputOrientation?,
    hinged: Bool
  ) -> OutputOrientation {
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
