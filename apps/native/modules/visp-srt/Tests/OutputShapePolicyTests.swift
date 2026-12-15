import Testing
@testable import VispSrtPolicy

private let allShapes: [OutputShape] = [.auto, .portrait, .landscape]

@Test func withoutAHingeEveryShapeFollowsTheOrientation() {
  for shape in allShapes {
    let portrait = OutputShapePolicy.screenSize(width: 1920, height: 1080, orientation: .portrait, shape: shape, hinged: false)
    #expect(portrait.width == 1080 && portrait.height == 1920)
    let landscape = OutputShapePolicy.screenSize(width: 1920, height: 1080, orientation: .landscapeLeft, shape: shape, hinged: false)
    #expect(landscape.width == 1920 && landscape.height == 1080)
    #expect(!OutputShapePolicy.cropsCapture(orientation: .portrait, shape: shape, hinged: false))
    #expect(!OutputShapePolicy.cropsCapture(orientation: .landscapeLeft, shape: shape, hinged: false))
  }
}

@Test func aHingeDeviceOnAutoFollowsTheOrientation() {
  let cases: [(OutputOrientation, Int, Int)] = [
    (.portrait, 1080, 1920),
    (.portraitUpsideDown, 1080, 1920),
    (.landscapeRight, 1920, 1080),
    (.landscapeLeft, 1920, 1080),
  ]
  for (orientation, width, height) in cases {
    let size = OutputShapePolicy.screenSize(width: 1920, height: 1080, orientation: orientation, shape: .auto, hinged: true)
    #expect(size.width == width && size.height == height)
    #expect(!OutputShapePolicy.cropsCapture(orientation: orientation, shape: .auto, hinged: true))
  }
}

@Test func theBookPoseForcedHorizontalCrops() {
  let size = OutputShapePolicy.screenSize(width: 1920, height: 1080, orientation: .portrait, shape: .landscape, hinged: true)
  #expect(size.width == 1920 && size.height == 1080)
  #expect(OutputShapePolicy.cropsCapture(orientation: .portrait, shape: .landscape, hinged: true))
}

@Test func theTurnedPoseForcedVerticalCrops() {
  let size = OutputShapePolicy.screenSize(width: 1920, height: 1080, orientation: .landscapeRight, shape: .portrait, hinged: true)
  #expect(size.width == 1080 && size.height == 1920)
  #expect(OutputShapePolicy.cropsCapture(orientation: .landscapeRight, shape: .portrait, hinged: true))
}

@Test func aVerticalShapeInTheBookPoseDoesNotCrop() {
  let size = OutputShapePolicy.screenSize(width: 1920, height: 1080, orientation: .portrait, shape: .portrait, hinged: true)
  #expect(size.width == 1080 && size.height == 1920)
  #expect(!OutputShapePolicy.cropsCapture(orientation: .portrait, shape: .portrait, hinged: true))
}

@Test func aHorizontalShapeInTheTurnedPoseDoesNotCrop() {
  let size = OutputShapePolicy.screenSize(width: 1920, height: 1080, orientation: .landscapeLeft, shape: .landscape, hinged: true)
  #expect(size.width == 1920 && size.height == 1080)
  #expect(!OutputShapePolicy.cropsCapture(orientation: .landscapeLeft, shape: .landscape, hinged: true))
}

@Test func outputShapesParseFromTheirPropValues() {
  #expect(OutputShape(rawValue: "auto") == .auto)
  #expect(OutputShape(rawValue: "portrait") == .portrait)
  #expect(OutputShape(rawValue: "landscape") == .landscape)
  #expect(OutputShape(rawValue: "square") == nil)
}
