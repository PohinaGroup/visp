import Testing
@testable import VispSrtPolicy

@Test func keepsInterfaceOrientationWhenItMatchesTheLayout() {
  #expect(OutputOrientationPolicy.resolve(interface: .portrait, boundsLandscape: false, boundsPortrait: true, device: nil, camera: nil, hinged: false) == .portrait)
  #expect(OutputOrientationPolicy.resolve(interface: .landscapeLeft, boundsLandscape: true, boundsPortrait: false, device: nil, camera: nil, hinged: false) == .landscapeLeft)
}

@Test func landscapeBoundsOverrideAPortraitInterfaceOnDevicesWithoutAHinge() {
  #expect(OutputOrientationPolicy.resolve(interface: .portrait, boundsLandscape: true, boundsPortrait: false, device: nil, camera: nil, hinged: false) == .landscapeRight)
}

@Test func fallsBackToBoundsThenDeviceThenPortrait() {
  #expect(OutputOrientationPolicy.resolve(interface: nil, boundsLandscape: false, boundsPortrait: true, device: .landscapeLeft, camera: nil, hinged: false) == .portrait)
  #expect(OutputOrientationPolicy.resolve(interface: nil, boundsLandscape: false, boundsPortrait: false, device: .landscapeLeft, camera: nil, hinged: false) == .landscapeLeft)
  #expect(OutputOrientationPolicy.resolve(interface: nil, boundsLandscape: false, boundsPortrait: false, device: nil, camera: nil, hinged: false) == .portrait)
}

@Test func aLandscapePaneNeverOverridesAPortraitInterfaceOnAHingeDevice() {
  #expect(OutputOrientationPolicy.resolve(interface: .portrait, boundsLandscape: true, boundsPortrait: false, device: nil, camera: nil, hinged: true) == .portrait)
}

@Test func aPortraitPaneNeverOverridesALandscapeInterfaceOnAHingeDevice() {
  #expect(OutputOrientationPolicy.resolve(interface: .landscapeRight, boundsLandscape: false, boundsPortrait: true, device: nil, camera: nil, hinged: true) == .landscapeRight)
}

@Test func aPortraitPaneKeepsALandscapeInterfaceWithoutAHinge() {
  #expect(OutputOrientationPolicy.resolve(interface: .landscapeLeft, boundsLandscape: false, boundsPortrait: true, device: nil, camera: nil, hinged: false) == .landscapeLeft)
}

@Test func aSquareOrEmptyViewKeepsTheInterfaceOrientationWithoutAHinge() {
  #expect(OutputOrientationPolicy.resolve(interface: .portraitUpsideDown, boundsLandscape: false, boundsPortrait: false, device: .landscapeLeft, camera: nil, hinged: false) == .portraitUpsideDown)
}

@Test func aHingeDeviceWithoutAnInterfaceOrientationFallsBackLikeOtherDevices() {
  #expect(OutputOrientationPolicy.resolve(interface: nil, boundsLandscape: true, boundsPortrait: false, device: .portrait, camera: nil, hinged: true) == .landscapeRight)
  #expect(OutputOrientationPolicy.resolve(interface: nil, boundsLandscape: false, boundsPortrait: true, device: .landscapeLeft, camera: nil, hinged: true) == .portrait)
  #expect(OutputOrientationPolicy.resolve(interface: nil, boundsLandscape: false, boundsPortrait: false, device: .portraitUpsideDown, camera: nil, hinged: true) == .portraitUpsideDown)
}

@Test func aHingeDeviceKeepsAnUpsideDownInterfaceInALandscapePane() {
  #expect(OutputOrientationPolicy.resolve(interface: .portraitUpsideDown, boundsLandscape: true, boundsPortrait: false, device: .landscapeLeft, camera: nil, hinged: true) == .portraitUpsideDown)
}

@Test func horizonLevelAnglesMapToOutputOrientations() {
  #expect(OutputOrientation(horizonLevelAngle: 0) == .landscapeRight)
  #expect(OutputOrientation(horizonLevelAngle: 90) == .portrait)
  #expect(OutputOrientation(horizonLevelAngle: 180) == .landscapeLeft)
  #expect(OutputOrientation(horizonLevelAngle: 270) == .portraitUpsideDown)
}

@Test func otherHorizonLevelAnglesGiveNoOrientation() {
  #expect(OutputOrientation(horizonLevelAngle: 45) == nil)
  #expect(OutputOrientation(horizonLevelAngle: -90) == nil)
  #expect(OutputOrientation(horizonLevelAngle: 360) == nil)
  #expect(OutputOrientation(horizonLevelAngle: .nan) == nil)
  #expect(OutputOrientation(horizonLevelAngle: .infinity) == nil)
}

@Test func aHingeDeviceOpenLikeABookFollowsTheCamera() {
  #expect(OutputOrientationPolicy.resolve(interface: .landscapeLeft, boundsLandscape: true, boundsPortrait: false, device: .portrait, camera: .portrait, hinged: true) == .portrait)
}

@Test func aHingeDeviceOnATableFollowsTheCamera() {
  #expect(OutputOrientationPolicy.resolve(interface: .portrait, boundsLandscape: false, boundsPortrait: true, device: .landscapeLeft, camera: .landscapeRight, hinged: true) == .landscapeRight)
}

@Test func aHingeDeviceWithoutACameraReadingKeepsTheInterface() {
  #expect(OutputOrientationPolicy.resolve(interface: .landscapeLeft, boundsLandscape: true, boundsPortrait: false, device: .portrait, camera: nil, hinged: true) == .landscapeLeft)
}

@Test func aHingeDeviceWithoutACameraOrInterfaceReadingFallsBackToTheBounds() {
  #expect(OutputOrientationPolicy.resolve(interface: nil, boundsLandscape: true, boundsPortrait: false, device: .portrait, camera: nil, hinged: true) == .landscapeRight)
}

@Test func theCameraIsIgnoredWithoutAHinge() {
  #expect(OutputOrientationPolicy.resolve(interface: .landscapeLeft, boundsLandscape: true, boundsPortrait: false, device: nil, camera: .portrait, hinged: false) == .landscapeLeft)
}
