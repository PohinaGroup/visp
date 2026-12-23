@preconcurrency import AVFoundation
import AVKit
import HaishinKit
import UIKit
import os

/// Owns the camera-capture scene accessory that shows a monitor on the iPhone
/// Duo's outer screen while the phone is open. Below iOS 27.1 every call does
/// nothing. It only reads the mixer's output: it never touches the capture
/// session or the encoder.
@MainActor
final class OuterScreenCoordinator {
  nonisolated static let shared = OuterScreenCoordinator()

  var onAvailabilityChange: ((Bool) -> Void)?

  /// Whether the system can show the outer screen now. Behind a lock because JS
  /// reads it synchronously from its own thread.
  nonisolated var isAvailable: Bool {
    availability.withLock { $0 }
  }

  private nonisolated let availability = OSAllocatedUnfairLock(initialState: false)
  /// What JS asked for, kept across `detach()` and applied by the next `attach`.
  private var wantsEnabled = false
  /// An `OuterScreenAttachment`, typed loosely because a stored property cannot
  /// carry an availability check.
  private var attachment: AnyObject?
  /// Weak, so a camera view that goes away still takes its capture session along.
  private weak var mixer: MediaMixer?
  private var activeCameraID: (() -> String?)?
  private var screen: OuterScreenView?
  private var frameTap: DisplayLayerFrameTap?
  /// The last queued change to the mixer's outputs. Each waits for the one
  /// before, so a tap is never removed before it was added.
  private var tapWork: Task<Void, Never>?

  private nonisolated init() {}

  func attach(host: UIView, mixer: MediaMixer, activeCameraID: @escaping () -> String?) {
    guard #available(iOS 27.1, *) else { return }
    tearDown()
    guard let owner = Self.viewController(owning: host) else { return }
    self.mixer = mixer
    self.activeCameraID = activeCameraID

    // No session role: the system assigns the camera-capture one itself.
    let configuration = UISceneConfiguration()
    configuration.delegateClass = OuterScreenSceneDelegate.self
    let registration = owner.registerSceneAccessory(
      .cameraCapture(sceneConfiguration: configuration)
    )
    registration.isEnabled = wantsEnabled
    let observer = OuterScreenAvailabilityView(registration: registration) { [weak self] in
      self?.setAvailable($0)
    }
    host.addSubview(observer)
    attachment = OuterScreenAttachment(
      owner: owner,
      registration: registration,
      observer: observer
    )
  }

  func detach() async {
    tearDown()
    await tapWork?.value
  }

  func setEnabled(_ enabled: Bool) {
    guard #available(iOS 27.1, *) else { return }
    wantsEnabled = enabled
    (attachment as? OuterScreenAttachment)?.registration.isEnabled = enabled
  }

  /// The direction coordinator does not report a camera switch, so the camera
  /// view does.
  func activeCameraDidChange() {
    screen?.updateMirroring(activeCameraID: activeCameraID?())
  }

  fileprivate func connect(_ screen: OuterScreenView) {
    releaseScreen()
    guard let mixer else { return }
    self.screen = screen
    let tap = DisplayLayerFrameTap(layer: screen.pictureLayer, dropsWhenNotReady: true)
    frameTap = tap
    enqueueTapWork { await mixer.addOutput(tap) }
    WatchBridge.shared.onSnapshot = { [weak self] _ in
      DispatchQueue.main.async { self?.screen?.render() }
    }
    activeCameraDidChange()
  }

  /// A scene can disconnect after the next one connected, so only the current
  /// screen may release the tap.
  fileprivate func disconnect(_ screen: OuterScreenView) {
    guard self.screen === screen else { return }
    releaseScreen()
  }

  private func tearDown() {
    guard #available(iOS 27.1, *) else { return }
    if let attachment = attachment as? OuterScreenAttachment {
      attachment.observer.removeFromSuperview()
      attachment.owner?.unregisterSceneAccessory(attachment.registration)
    }
    attachment = nil
    releaseScreen()
    mixer = nil
    activeCameraID = nil
    setAvailable(false)
  }

  private func releaseScreen() {
    guard let screen else { return }
    WatchBridge.shared.onSnapshot = nil
    let layer = screen.pictureLayer
    if let frameTap {
      enqueueTapWork { [weak mixer] in
        await mixer?.removeOutput(frameTap)
        layer.flushAndRemoveImage()
      }
    }
    frameTap = nil
    self.screen = nil
  }

  private func enqueueTapWork(_ work: @escaping @MainActor () async -> Void) {
    tapWork = Task { [previous = tapWork] in
      await previous?.value
      await work()
    }
  }

  private func setAvailable(_ available: Bool) {
    guard available != isAvailable else { return }
    availability.withLock { $0 = available }
    onAvailabilityChange?(available)
  }

  private static func viewController(owning view: UIView) -> UIViewController? {
    var responder: UIResponder? = view
    while let current = responder {
      if let controller = current as? UIViewController { return controller }
      responder = current.next
    }
    return nil
  }
}

@available(iOS 27.1, *)
@MainActor
private final class OuterScreenAttachment {
  private(set) weak var owner: UIViewController?
  let registration: UISceneAccessoryRegistration
  let observer: OuterScreenAvailabilityView

  init(
    owner: UIViewController,
    registration: UISceneAccessoryRegistration,
    observer: OuterScreenAvailabilityView
  ) {
    self.owner = owner
    self.registration = registration
    self.observer = observer
  }
}

/// UIKit documents `isAvailable` as observable during `updateProperties` and
/// `layoutSubviews`, not through key-value observing. This empty view reads it
/// there, and UIKit runs `updateProperties` again when it changes.
@available(iOS 27.1, *)
private final class OuterScreenAvailabilityView: UIView {
  private let registration: UISceneAccessoryRegistration
  private let onUpdate: (Bool) -> Void

  init(registration: UISceneAccessoryRegistration, onUpdate: @escaping (Bool) -> Void) {
    self.registration = registration
    self.onUpdate = onUpdate
    super.init(frame: .zero)
    isUserInteractionEnabled = false
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func updateProperties() {
    super.updateProperties()
    onUpdate(registration.isAvailable)
  }
}

/// Created by UIKit when the system presents the accessory.
@available(iOS 27.1, *)
final class OuterScreenSceneDelegate: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?
  private var screen: OuterScreenView?
  private var directionCoordinator: AVCaptureDeviceDirectionCoordinator?

  func scene(
    _ scene: UIScene,
    willConnectTo session: UISceneSession,
    options connectionOptions: UIScene.ConnectionOptions
  ) {
    guard let windowScene = scene as? UIWindowScene else { return }
    let screen = OuterScreenView()
    let controller = UIViewController()
    controller.view = screen
    let window = UIWindow(windowScene: windowScene)
    window.rootViewController = controller
    // Shown without becoming key, so the main window keeps the keyboard.
    window.isHidden = false
    self.window = window
    self.screen = screen

    // The device types `VispSrtView.captureDevice(position:)` picks from.
    directionCoordinator = AVCaptureDeviceDirectionCoordinator(
      view: screen,
      deviceTypes: [
        .builtInTripleCamera, .builtInDualWideCamera, .builtInDualCamera, .builtInWideAngleCamera,
      ]
    ) { [weak screen] directions in
      screen?.forwardCameraIDs = Set(directions.forwardFacingDeviceDescriptors.map(\.uniqueID))
      OuterScreenCoordinator.shared.activeCameraDidChange()
    }
    screen.render()
    OuterScreenCoordinator.shared.connect(screen)
  }

  func sceneDidDisconnect(_ scene: UIScene) {
    directionCoordinator = nil
    if let screen {
      screen.stopClock()
      OuterScreenCoordinator.shared.disconnect(screen)
    }
    screen = nil
    window = nil
  }
}

private final class OuterScreenPictureView: UIView {
  override class var layerClass: AnyClass { AVSampleBufferDisplayLayer.self }

  var displayLayer: AVSampleBufferDisplayLayer {
    layer as! AVSampleBufferDisplayLayer
  }
}

/// The monitor: the program picture, a status row on top and chat at the bottom.
/// Display only.
private final class OuterScreenView: UIView {
  /// The cameras that face whoever looks at this screen.
  var forwardCameraIDs: Set<String> = []

  var pictureLayer: AVSampleBufferDisplayLayer { picture.displayLayer }

  private let picture = OuterScreenPictureView()
  private let stateLabel = UILabel()
  private let elapsedLabel = UILabel()
  private let audioLabel = UILabel()
  private let statusRow = UIStackView()
  private let chatRows = UIStackView()
  private var messages: [WatchChatMessage] = []
  private var clock: Timer?

  init() {
    super.init(frame: .zero)
    isUserInteractionEnabled = false
    backgroundColor = .black
    picture.displayLayer.videoGravity = .resizeAspect

    stateLabel.font = OuterScreenStyle.barlow(size: 20)
    elapsedLabel.font = OuterScreenStyle.plexMono(size: 20)
    elapsedLabel.textColor = OuterScreenStyle.text
    audioLabel.font = OuterScreenStyle.plexMono(size: 16)
    for label in [stateLabel, elapsedLabel, audioLabel] {
      label.adjustsFontSizeToFitWidth = true
      label.minimumScaleFactor = 0.6
      statusRow.addArrangedSubview(label)
    }
    statusRow.spacing = 14
    statusRow.alignment = .center
    chatRows.axis = .vertical
    chatRows.spacing = 6
    for rows in [statusRow, chatRows] {
      rows.isLayoutMarginsRelativeArrangement = true
      rows.insetsLayoutMarginsFromSafeArea = false
      rows.directionalLayoutMargins = .init(top: 8, leading: 12, bottom: 8, trailing: 12)
      rows.backgroundColor = OuterScreenStyle.scrim
      rows.layer.cornerRadius = 12
    }

    for view in [picture, statusRow, chatRows] {
      view.translatesAutoresizingMaskIntoConstraints = false
      addSubview(view)
    }
    let safe = safeAreaLayoutGuide
    NSLayoutConstraint.activate([
      picture.topAnchor.constraint(equalTo: topAnchor),
      picture.bottomAnchor.constraint(equalTo: bottomAnchor),
      picture.leadingAnchor.constraint(equalTo: leadingAnchor),
      picture.trailingAnchor.constraint(equalTo: trailingAnchor),
      statusRow.topAnchor.constraint(equalTo: safe.topAnchor, constant: 12),
      statusRow.leadingAnchor.constraint(equalTo: safe.leadingAnchor, constant: 12),
      statusRow.trailingAnchor.constraint(lessThanOrEqualTo: safe.trailingAnchor, constant: -12),
      chatRows.bottomAnchor.constraint(equalTo: safe.bottomAnchor, constant: -12),
      chatRows.leadingAnchor.constraint(equalTo: safe.leadingAnchor, constant: 12),
      chatRows.trailingAnchor.constraint(lessThanOrEqualTo: safe.trailingAnchor, constant: -12),
    ])
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  func render() {
    let data = WatchBridge.shared.latestSnapshotData
    let model = OuterScreenModel.make(from: data, now: .now)
    // An unreadable snapshot also reads as "OFF AIR", which could be wrong while
    // live, so without a readable one the picture stands alone.
    statusRow.isHidden = data.flatMap { try? WatchSnapshot.decode($0) } == nil
    stateLabel.text = model.stateLabel
    stateLabel.textColor = OuterScreenStyle.stateColor(model.stateLabel)
    elapsedLabel.text = model.elapsed
    elapsedLabel.isHidden = model.elapsed == nil
    let audio = OuterScreenStyle.audioTier(model.audioTier)
    audioLabel.text = "MIC \(audio.label)"
    audioLabel.textColor = audio.color
    renderChat(model.messages)

    if model.stateLabel == "LIVE" {
      startClock()
    } else {
      stopClock()
    }
  }

  func updateMirroring(activeCameraID: String?) {
    let mirrored = activeCameraID.map(forwardCameraIDs.contains) ?? false
    picture.transform = mirrored ? CGAffineTransform(scaleX: -1, y: 1) : .identity
  }

  func stopClock() {
    clock?.invalidate()
    clock = nil
  }

  private func startClock() {
    guard clock == nil else { return }
    clock = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
      MainActor.assumeIsolated { self?.render() }
    }
  }

  private func renderChat(_ messages: [WatchChatMessage]) {
    chatRows.isHidden = messages.isEmpty
    guard messages != self.messages else { return }
    self.messages = messages
    chatRows.arrangedSubviews.forEach { $0.removeFromSuperview() }
    for message in messages {
      let line = NSMutableAttributedString(
        string: message.senderName,
        attributes: [
          .font: OuterScreenStyle.barlow(size: 17),
          .foregroundColor: UIColor(chatHex: message.senderColor) ?? OuterScreenStyle.text,
        ]
      )
      line.append(NSAttributedString(
        string: "  \(message.text)",
        attributes: [
          .font: OuterScreenStyle.barlow(size: 17, bold: false),
          .foregroundColor: OuterScreenStyle.text,
        ]
      ))
      let label = UILabel()
      label.numberOfLines = 2
      label.attributedText = line
      chatRows.addArrangedSubview(label)
    }
  }
}

/// Colors copied from the app's own values in `src/`: text and the reconnecting
/// amber from `components/stream-screen.styles.ts`, the live red from its
/// `liveDot`, the audio tiers from `lib/audio-level.ts`.
@MainActor
private enum OuterScreenStyle {
  static let text = color("#f0f1f2")
  static let scrim = UIColor.black.withAlphaComponent(0.6)

  private static let red = color("#ff354d")
  private static let amber = color("#f5c542")
  private static let green = color("#3fca5a")
  private static let gray = color("#8a93a2")

  static func stateColor(_ label: String) -> UIColor {
    switch label {
    case "LIVE": red
    case "RECONNECTING": amber
    default: gray
    }
  }

  static func audioTier(_ tier: Int) -> (label: String, color: UIColor) {
    switch tier {
    case 1: ("low", green)
    case 2: ("high", amber)
    case 3: ("loud", red)
    default: ("silent", gray)
    }
  }

  // The native app does not bundle Barlow or Plex Mono today, so these resolve
  // to the system fonts until it does.
  static func barlow(size: CGFloat, bold: Bool = true) -> UIFont {
    UIFont(name: bold ? "Barlow-Bold" : "Barlow-Regular", size: size)
      ?? .systemFont(ofSize: size, weight: bold ? .bold : .regular)
  }

  static func plexMono(size: CGFloat) -> UIFont {
    UIFont(name: "IBMPlexMono-Bold", size: size)
      ?? .monospacedSystemFont(ofSize: size, weight: .bold)
  }

  private static func color(_ hex: String) -> UIColor {
    UIColor(chatHex: hex) ?? .white
  }
}
