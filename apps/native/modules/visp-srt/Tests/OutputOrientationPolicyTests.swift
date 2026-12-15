import Testing
@testable import VispSrtPolicy

@Test func keepsInterfaceOrientationWhenItMatchesTheLayout() {
  #expect(OutputOrientationPolicy.resolve(interface: .portrait, boundsLandscape: false, boundsPortrait: true, device: nil, hinged: false) == .portrait)
  #expect(OutputOrientationPolicy.resolve(interface: .landscapeLeft, boundsLandscape: true, boundsPortrait: false, device: nil, hinged: false) == .landscapeLeft)
}

@Test func landscapeBoundsOverrideAPortraitInterfaceOnDevicesWithoutAHinge() {
  #expect(OutputOrientationPolicy.resolve(interface: .portrait, boundsLandscape: true, boundsPortrait: false, device: nil, hinged: false) == .landscapeRight)
}

@Test func fallsBackToBoundsThenDeviceThenPortrait() {
  #expect(OutputOrientationPolicy.resolve(interface: nil, boundsLandscape: false, boundsPortrait: true, device: .landscapeLeft, hinged: false) == .portrait)
  #expect(OutputOrientationPolicy.resolve(interface: nil, boundsLandscape: false, boundsPortrait: false, device: .landscapeLeft, hinged: false) == .landscapeLeft)
  #expect(OutputOrientationPolicy.resolve(interface: nil, boundsLandscape: false, boundsPortrait: false, device: nil, hinged: false) == .portrait)
}

@Test func aLandscapePaneNeverOverridesAPortraitInterfaceOnAHingeDevice() {
  #expect(OutputOrientationPolicy.resolve(interface: .portrait, boundsLandscape: true, boundsPortrait: false, device: nil, hinged: true) == .portrait)
}

@Test func aPortraitPaneNeverOverridesALandscapeInterfaceOnAHingeDevice() {
  #expect(OutputOrientationPolicy.resolve(interface: .landscapeRight, boundsLandscape: false, boundsPortrait: true, device: nil, hinged: true) == .landscapeRight)
}

@Test func aPortraitPaneKeepsALandscapeInterfaceWithoutAHinge() {
  #expect(OutputOrientationPolicy.resolve(interface: .landscapeLeft, boundsLandscape: false, boundsPortrait: true, device: nil, hinged: false) == .landscapeLeft)
}

@Test func aSquareOrEmptyViewKeepsTheInterfaceOrientationWithoutAHinge() {
  #expect(OutputOrientationPolicy.resolve(interface: .portraitUpsideDown, boundsLandscape: false, boundsPortrait: false, device: .landscapeLeft, hinged: false) == .portraitUpsideDown)
}

@Test func aHingeDeviceWithoutAnInterfaceOrientationFallsBackLikeOtherDevices() {
  #expect(OutputOrientationPolicy.resolve(interface: nil, boundsLandscape: true, boundsPortrait: false, device: .portrait, hinged: true) == .landscapeRight)
  #expect(OutputOrientationPolicy.resolve(interface: nil, boundsLandscape: false, boundsPortrait: true, device: .landscapeLeft, hinged: true) == .portrait)
  #expect(OutputOrientationPolicy.resolve(interface: nil, boundsLandscape: false, boundsPortrait: false, device: .portraitUpsideDown, hinged: true) == .portraitUpsideDown)
}

@Test func aHingeDeviceKeepsAnUpsideDownInterfaceInALandscapePane() {
  #expect(OutputOrientationPolicy.resolve(interface: .portraitUpsideDown, boundsLandscape: true, boundsPortrait: false, device: .landscapeLeft, hinged: true) == .portraitUpsideDown)
}
