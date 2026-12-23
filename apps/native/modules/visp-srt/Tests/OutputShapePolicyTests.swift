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

@Test func theBookPoseCropIsTheMiddleOfTheScaledFrame() {
  let rect = OutputShapePolicy.centreCrop(imageWidth: 1920, imageHeight: 3414, screenWidth: 1920, screenHeight: 1080)
  #expect(rect.x == 0 && rect.y == 1167 && rect.width == 1920 && rect.height == 1080)
}

@Test func theTurnedPoseCropIsTheMiddleOfTheScaledFrame() {
  let rect = OutputShapePolicy.centreCrop(imageWidth: 3414, imageHeight: 1920, screenWidth: 1080, screenHeight: 1920)
  #expect(rect.x == 1167 && rect.y == 0 && rect.width == 1080 && rect.height == 1920)
}

@Test func equalSizesCropNothing() {
  let rect = OutputShapePolicy.centreCrop(imageWidth: 1920, imageHeight: 1080, screenWidth: 1920, screenHeight: 1080)
  #expect(rect.x == 0 && rect.y == 0 && rect.width == 1920 && rect.height == 1080)
}

@Test func oddDifferencesLandOnWholePixelsInsideTheImage() {
  let cases: [(Double, Double, Double, Double)] = [
    (1920, 1081, 1920, 1080),
    (1921, 1080, 1920, 1080),
    (1920, 3413.333, 1920, 1080),
    (3413.333, 1920, 1080, 1920),
  ]
  for (imageWidth, imageHeight, screenWidth, screenHeight) in cases {
    let rect = OutputShapePolicy.centreCrop(
      imageWidth: imageWidth, imageHeight: imageHeight,
      screenWidth: screenWidth, screenHeight: screenHeight
    )
    #expect(rect.x == rect.x.rounded() && rect.y == rect.y.rounded())
    #expect(rect.x >= 0 && rect.y >= 0)
    #expect(rect.x + rect.width <= imageWidth && rect.y + rect.height <= imageHeight)
    #expect(rect.width == screenWidth && rect.height == screenHeight)
  }
}
