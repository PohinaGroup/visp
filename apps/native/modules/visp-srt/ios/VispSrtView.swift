@preconcurrency import AVFoundation
@preconcurrency import Combine
internal import ExpoModulesCore
import HaishinKit
import SRTHaishinKit
import UIKit
import VideoToolbox

private enum VispSrtFailure: LocalizedError {
  case audioInputUnavailable
  case cameraUnavailable
  case configurationUnavailable
  case connectionFailed
  case invalidURL
  case permissionDenied

  var errorDescription: String? {
    switch self {
    case .audioInputUnavailable:
      return "That microphone is no longer available."
    case .cameraUnavailable:
      return "The camera or microphone is unavailable."
    case .configurationUnavailable:
      return "That camera setting is not available on this device."
    case .connectionFailed:
      return "VISP could not connect to the relay."
    case .invalidURL:
      return "Paste the SRT publish URL supplied by VISP."
    case .permissionDenied:
      return "Camera and microphone access is required."
    }
  }
}

private struct CameraFormatCapability {
  let frameRates: [Int]
  let height: Int
  let stabilizationFrameRates: [Int]
  let width: Int
}

private struct CameraCapability {
  let formats: [CameraFormatCapability]
  let name: String
  let position: AVCaptureDevice.Position
  let zoomLevels: [Double]
}

private struct VideoConfiguration: Equatable {
  let frameRate: Int
  let height: Int
  let position: AVCaptureDevice.Position
  let width: Int
}

// Peak-level meter fed by the mixer's audio output. Buffers arrive on a single
// delivery task, so the throttle state needs no locking.
private final class AudioLevelTap: MediaMixerOutput, @unchecked Sendable {
  let videoTrackId: UInt8? = nil
  let audioTrackId: UInt8? = UInt8.max

  private let onLevel: @Sendable (Float) -> Void
  private var lastEmit = ContinuousClock.now

  init(onLevel: @escaping @Sendable (Float) -> Void) {
    self.onLevel = onLevel
  }

  func mixer(_ mixer: MediaMixer, didOutput sampleBuffer: CMSampleBuffer) {}

  func selectTrack(_ id: UInt8?, mediaType: CMFormatDescription.MediaType) async {}

  func mixer(_ mixer: MediaMixer, didOutput buffer: AVAudioPCMBuffer, when: AVAudioTime) {
    let now = ContinuousClock.now
    guard lastEmit.duration(to: now) > .milliseconds(150) else {
      return
    }
    let frames = Int(buffer.frameLength)
    guard frames > 0 else {
      return
    }
    var peak: Float = 0
    if let samples = buffer.floatChannelData?[0] {
      for index in 0..<frames {
        peak = max(peak, abs(samples[index]))
      }
    } else if let samples = buffer.int16ChannelData?[0] {
      for index in 0..<frames {
        peak = max(peak, abs(Float(samples[index])) / Float(Int16.max))
      }
    } else {
      return
    }
    lastEmit = now
    onLevel(min(peak, 1))
  }
}

// Downscaled stills for the Watch viewfinder, fed by the mixer's video output.
// Buffers arrive on a single delivery task, so the throttle state needs no
// locking. WatchConnectivity is a message channel, not a stream: 1 fps of tiny
// JPEGs is the ceiling, and the reachability gate keeps this free when the
// Watch app is not in the foreground.
private final class PreviewFrameTap: MediaMixerOutput, @unchecked Sendable {
  let videoTrackId: UInt8? = UInt8.max
  let audioTrackId: UInt8? = nil

  private static let context = CIContext(options: [.useSoftwareRenderer: false])
  private static let targetWidth = 160.0
  private static let colorSpace = CGColorSpaceCreateDeviceRGB()

  private let onFrame: @Sendable (Data) -> Void
  private let encodeQueue = DispatchQueue(label: "visp.watch.preview", qos: .utility)
  private let encodeLock = NSLock()
  private var isEncoding = false
  private var lastSent: ContinuousClock.Instant?

  init(onFrame: @escaping @Sendable (Data) -> Void) {
    self.onFrame = onFrame
  }

  func mixer(_ mixer: MediaMixer, didOutput sampleBuffer: CMSampleBuffer) {
    let now = ContinuousClock.now
    if let lastSent, lastSent.duration(to: now) < .seconds(1) {
      return
    }
    guard
      PreviewFramePolicy.shouldSendFrame(
        now: now,
        lastSent: lastSent,
        reachable: WatchBridge.shared.isWatchReachable,
        inFlight: WatchBridge.shared.isFrameInFlight
      ),
      let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer)
    else {
      return
    }
    encodeLock.lock()
    if isEncoding {
      encodeLock.unlock()
      return
    }
    isEncoding = true
    encodeLock.unlock()
    lastSent = now

    let retainedBuffer = pixelBuffer
    let onFrame = self.onFrame
    encodeQueue.async { [weak self] in
      defer {
        self?.encodeLock.lock()
        self?.isEncoding = false
        self?.encodeLock.unlock()
      }
      let image = CIImage(cvPixelBuffer: retainedBuffer)
      let scale = min(1, Self.targetWidth / image.extent.width)
      let scaled = image.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
      guard
        let jpeg = Self.context.jpegRepresentation(
          of: scaled,
          colorSpace: Self.colorSpace,
          options: [kCGImageDestinationLossyCompressionQuality as CIImageRepresentationOption: 0.4]
        )
      else {
        return
      }
      onFrame(jpeg)
    }
  }

  func selectTrack(_ id: UInt8?, mediaType: CMFormatDescription.MediaType) async {}

  func mixer(_ mixer: MediaMixer, didOutput buffer: AVAudioPCMBuffer, when: AVAudioTime) {}
}

// Cuts the centred, screen-sized part out of the camera image that aspect fill
// has scaled past the screen, and moves it to the origin, where the GPU
// renderer composites it. HaishinKit applies fill's `region` only on its CPU
// path, so without this the GPU path streams the image's bottom or left edge.
// Registered only while a forced stream shape crops the camera frame; read and
// written only on the ScreenActor, so the size needs no locking.
private final class CentreCropEffect: VideoEffect, @unchecked Sendable {
  var screenSize: CGSize

  init(screenSize: CGSize) {
    self.screenSize = screenSize
  }

  func execute(_ image: CIImage) -> CIImage {
    let extent = image.extent
    let crop = OutputShapePolicy.centreCrop(
      imageWidth: extent.width,
      imageHeight: extent.height,
      screenWidth: screenSize.width,
      screenHeight: screenSize.height
    )
    let rect = CGRect(
      x: extent.minX + crop.x,
      y: extent.minY + crop.y,
      width: crop.width,
      height: crop.height
    )
    return image
      .cropped(to: rect)
      .transformed(by: CGAffineTransform(translationX: -rect.minX, y: -rect.minY))
  }
}

@MainActor
final class VispSrtView: ExpoView {
  let onStateChange = EventDispatcher()
  let onAudioLevel = EventDispatcher()
  let onStats = EventDispatcher()

  /// True on a device with a hinge (iPhone Duo). Gates Duo-only behaviour.
  var hinged = false {
    didSet {
      guard hinged != oldValue else { return }
      replaceRotationCoordinator()
      // Returns early while a stream is live (lockedOrientation is set), so it
      // can only re-pick the preview orientation.
      applyVideoOrientationIfNeeded()
    }
  }

  /// True letterboxes the preview (aspect fit) for the open Duo's picture
  /// pane. Display only: capture and the encoded picture are untouched.
  var previewFit = false {
    didSet {
      guard previewFit != oldValue else { return }
      preview.videoGravity = previewFit ? .resizeAspect : .resizeAspectFill
      preview.setNeedsDisplay()
    }
  }

  /// The stream shape picked on an open hinge device. Ignored without a hinge
  /// (see OutputShapePolicy). A change while live waits for stop(); a change
  /// while idle only re-sizes the mixer screen and never touches the camera.
  var outputShape: OutputShape = .auto {
    didSet {
      guard outputShape != oldValue, lockedShape == nil else { return }
      Task { @MainActor [weak self] in
        await self?.syncVideoMixerPipeline()
      }
    }
  }

  private let preview = MTHKView(frame: .zero)
  private var audioInputID: String?
  private var backgroundCameraAccessEnabled = false
  private var backgroundStopErrorPending = false
  private var connection: SRTConnection?
  private var connectionCancellable: AnyCancellable?
  private var configuration: VideoConfiguration?
  private lazy var cameraCapabilityCache = discoverCameraCapabilities()
  private var currentState: StreamState = .idle
  private var desiredURL: URL?
  private var intentionalStop = true
  /// Bumped by start() and stop(). Work that awaited a blocking connect checks
  /// it so a Stop pressed mid-connect is never followed by .live or .error.
  private var sessionGeneration = 0
  private var imageStabilizationEnabled = true
  private var lastPktSndLossTotal: Int32 = 0
  private var lastPktSndDropTotal: Int32 = 0
  private var lastPktSentTotal: Int64 = 0
  private var lastLinkDegraded: Bool?
  private var lockedOrientation: AVCaptureVideoOrientation?
  private var lastAppliedOrientation: AVCaptureVideoOrientation?
  /// Set with lockedOrientation in start() and cleared with it in stop(): the
  /// shape and hinge state of the live stream, so its size cannot move.
  private var lockedShape: OutputShape?
  private var lockedHinged = false
  private var mixer: MediaMixer?
  private var chatBitmap: CGImage?
  private var chatCorner = "bottom-left"
  private var chatGeneration = 0
  @ScreenActor private var chatScreenObject: ImageScreenObject?
  private var captionsBitmap: CGImage?
  @ScreenActor private var captionsScreenObject: ImageScreenObject?
  private var watermarkVisible = false
  private var lastWatermarkState: (visible: Bool, dodgeChat: Bool)?
  private var videoMixerOffscreen: Bool?
  private var liveCaptionsActive = false
  @ScreenActor private var watermarkScreenObject: ImageScreenObject?
  /// Non-nil exactly while it is registered on the current mixer's screen.
  @ScreenActor private var centreCropEffect: CentreCropEffect?
  private static let watermarkBitmap = renderWatermarkOverlay()?.cgImage
  private static let chatImageCache = NSCache<NSURL, UIImage>()
  private var retryPolicy = RetryPolicy()
  private var retryTask: Task<Void, Never>?
  private var selectedZoom = 1.0
  private var statsTask: Task<Void, Never>?
  private var stream: SRTStream?
  private var videoBitrateCeiling = 3_500_000
  private var targetVideoBitrate = 3_500_000
  private var bondingMode = "off"
  private var videoDevice: AVCaptureDevice? {
    didSet {
      guard hinged else { return }
      if videoDevice !== oldValue {
        replaceRotationCoordinator()
        OuterScreenCoordinator.shared.activeCameraDidChange()
      }
    }
  }
  /// Hinge devices only: the attached camera's `AVCaptureDevice.RotationCoordinator`
  /// (iOS 17+), typed loosely because a stored property cannot carry an
  /// availability check. Nil whenever `hinged` is false or no camera is attached.
  private var rotationCoordinator: NSObject?
  private var rotationObservation: NSKeyValueObservation?
  private let audioIsolation = AudioIsolationProcessor()
  private let liveCaptions = LiveCaptionsController()
  private var audioInputTask: Task<Void, Never>?
  private var audioIsolationMode: AudioIsolationMode = .off
  private var audioMuted = false
  private var voiceProcessingEngine: AVAudioEngine?
  private lazy var pictureInPicture: PictureInPictureCoordinator = {
    let coordinator = PictureInPictureCoordinator()
    coordinator.onFailure = { [weak self] in
      guard UIApplication.shared.applicationState == .background else {
        return
      }
      Task { @MainActor in
        await self?.stopForBackgroundVideoUnavailable()
      }
    }
    return coordinator
  }()

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    clipsToBounds = true
    backgroundColor = .black
    preview.videoGravity = .resizeAspectFill
    addSubview(preview)
    liveCaptions.attach(view: self)

    UIDevice.current.beginGeneratingDeviceOrientationNotifications()
    NotificationCenter.default.addObserver(
      self,
      selector: #selector(orientationDidChange),
      name: UIDevice.orientationDidChangeNotification,
      object: nil
    )
    NotificationCenter.default.addObserver(
      self,
      selector: #selector(didEnterBackground),
      name: UIApplication.didEnterBackgroundNotification,
      object: nil
    )
    NotificationCenter.default.addObserver(
      self,
      selector: #selector(thermalStateDidChange),
      name: ProcessInfo.thermalStateDidChangeNotification,
      object: nil
    )
  }

  deinit {
    NotificationCenter.default.removeObserver(self)
    UIDevice.current.endGeneratingDeviceOrientationNotifications()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    preview.frame = bounds
    // Programmatic ScreenOrientation.lockAsync changes the interface/layout
    // without a reliable UIDevice orientation event. Sync capture orientation
    // whenever our bounds aspect changes.
    applyVideoOrientationIfNeeded()
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    guard window == nil, currentState.shouldSuspendWhenDetached else {
      return
    }
    Task { @MainActor [weak self] in
      await self?.suspend()
    }
  }

  @discardableResult
  func prepare() async throws -> Bool {
    guard mixer == nil else {
      return false
    }
    let requestedPermissions =
      AVCaptureDevice.authorizationStatus(for: .video) == .notDetermined ||
      AVCaptureDevice.authorizationStatus(for: .audio) == .notDetermined
    emit(.preparing)

    guard await hasPermission(for: .video), await hasPermission(for: .audio) else {
      emit(.error, code: "permission-denied", message: VispSrtFailure.permissionDenied.localizedDescription)
      throw VispSrtFailure.permissionDenied
    }

    let configuration = try resolvedConfiguration()
    self.configuration = configuration
    guard
      let camera = captureDevice(position: configuration.position),
      let microphone = AVCaptureDevice.default(for: .audio)
    else {
      emit(.error, code: "device-unavailable", message: VispSrtFailure.cameraUnavailable.localizedDescription)
      throw VispSrtFailure.cameraUnavailable
    }

    do {
      let audioSession = AVAudioSession.sharedInstance()
      try configureAudioSession(audioSession)
      let audioInput = audioInputID.flatMap { selectedID in
        audioSession.availableInputs?.first(where: { $0.uid == selectedID })
      }
      if audioInputID != nil && audioInput == nil {
        audioInputID = nil
      }
      try audioSession.setPreferredInput(audioInput)

      let mixer = MediaMixer(multiTrackAudioMixingEnabled: true)
      videoMixerOffscreen = nil
      lastWatermarkState = nil
      await mixer.setSessionPreset(.inputPriority)
      nonisolated(unsafe) var backgroundCameraAccessEnabled = false
      nonisolated(unsafe) var captureSession: AVCaptureSession?
      await mixer.configuration { session in
        if session.isMultitaskingCameraAccessSupported {
          session.isMultitaskingCameraAccessEnabled = true
        }
        backgroundCameraAccessEnabled = session.isMultitaskingCameraAccessEnabled
        captureSession = session
      }
      self.backgroundCameraAccessEnabled = backgroundCameraAccessEnabled
      if backgroundCameraAccessEnabled, let captureSession {
        pictureInPicture.observeCaptureSession(captureSession)
      }
      try await attachVideo(camera, to: mixer, configuration: configuration)
      try await mixer.attachAudio(microphone)
      await setMuted(audioMuted)
      try await mixer.setFrameRate(Double(configuration.frameRate))
      let orientation = currentOrientation()
      await mixer.setVideoOrientation(orientation)
      lastAppliedOrientation = orientation
      await mixer.addOutput(preview)
      await mixer.addOutput(AudioLevelTap { [weak self] level in
        Task { @MainActor in
          self?.onAudioLevel(["level": level])
        }
      })
      await mixer.addOutput(PreviewFrameTap { jpeg in
        WatchBridge.shared.sendFrame(jpeg)
      })
      await mixer.startRunning()
      self.mixer = mixer
      if hinged {
        applyVideoOrientationIfNeeded()
        // Here, with no await since the mixer was set, so a suspend() during the
        // rest of prepare() always finds something to detach.
        OuterScreenCoordinator.shared.attach(host: self, mixer: mixer) { [weak self] in
          self?.videoDevice?.uniqueID
        }
      }
      syncAudioInputLoop()
      preview.resetPreviewTiming()
      await applyChatBitmap()
      await applyCaptionsBitmap()
      await applyWatermark()
      await syncVideoMixerPipeline()
      if backgroundStopErrorPending {
        backgroundStopErrorPending = false
        emit(
          .error,
          code: "background-video-unavailable",
          message: "The stream stopped because Picture in Picture could not continue."
        )
      } else {
        emit(.idle)
      }
      return requestedPermissions
    } catch {
      emit(.error, code: "capture-failed", message: VispSrtFailure.cameraUnavailable.localizedDescription)
      throw VispSrtFailure.cameraUnavailable
    }
  }

  func setAudioIsolation(
    mode: String,
    serverURL: String?,
    authCookie: String?
  ) async {
    let nextMode = AudioIsolationMode(rawValue: mode) ?? .off
    let becameNative = nextMode == .native && audioIsolationMode != .native
    audioIsolationMode = nextMode
    applyNativeVoiceProcessing(enabled: nextMode == .native, promptMicModes: becameNative)
    if mixer != nil {
      preview.resetPreviewTiming()
      try? configureAudioSession(AVAudioSession.sharedInstance())
    }

    let better = nextMode == .better
    let endpoint = better
      ? serverURL.flatMap { raw in
        URL(string: raw.hasSuffix("/") ? "\(raw)api/audio-isolation" : "\(raw)/api/audio-isolation")
      }
      : nil
    await audioIsolation.configure(
      mixer: mixer,
      enabled: better,
      endpoint: endpoint,
      authCookie: better ? authCookie : nil
    )
    syncAudioInputLoop()
  }

  private func configureAudioSession(_ audioSession: AVAudioSession) throws {
    // videoChat engages the system voice-processing pipeline (noise reduction /
    // AEC) used by Mic Modes; videoRecording is the quieter default for streams.
    let mode: AVAudioSession.Mode =
      audioIsolationMode == .native ? .videoChat : .videoRecording
    try audioSession.setCategory(
      .playAndRecord,
      mode: mode,
      options: [.defaultToSpeaker, .allowBluetoothHFP, .allowBluetoothA2DP, .allowAirPlay]
    )
    try audioSession.setActive(true)
  }

  private func applyNativeVoiceProcessing(enabled: Bool, promptMicModes: Bool = false) {
    if enabled {
      if voiceProcessingEngine == nil {
        let engine = AVAudioEngine()
        do {
          try engine.inputNode.setVoiceProcessingEnabled(true)
          voiceProcessingEngine = engine
        } catch {
          voiceProcessingEngine = nil
        }
      }
      if promptMicModes,
         #available(iOS 15.0, *),
         AVCaptureDevice.activeMicrophoneMode != .voiceIsolation {
        AVCaptureDevice.showSystemUserInterface(.microphoneModes)
      }
    } else {
      if let engine = voiceProcessingEngine {
        try? engine.inputNode.setVoiceProcessingEnabled(false)
      }
      voiceProcessingEngine = nil
    }
  }

  private func syncAudioInputLoop() {
    guard let mixer, audioIsolationMode == .better || liveCaptionsActive else {
      audioInputTask?.cancel()
      audioInputTask = nil
      return
    }
    if audioInputTask != nil {
      return
    }
    let audioIsolation = self.audioIsolation
    let liveCaptions = self.liveCaptions
    audioInputTask = Task.detached(priority: .userInitiated) {
      for await (track, buffer, when) in await mixer.audioInputStream {
        if Task.isCancelled {
          return
        }
        audioIsolation.handleInput(track: track, buffer: buffer, when: when)
        liveCaptions.handleInput(track: track, buffer: buffer, when: when)
      }
    }
  }

  private func stopAudioIsolationInputLoop() {
    liveCaptionsActive = false
    audioInputTask?.cancel()
    audioInputTask = nil
    applyNativeVoiceProcessing(enabled: false)
    Task {
      await liveCaptions.stop()
      await audioIsolation.configure(
        mixer: nil,
        enabled: false,
        endpoint: nil,
        authCookie: nil
      )
    }
  }

  func startLiveCaptions(language: String, better: Bool, wsUrl: String?) async -> Bool {
    let started = await liveCaptions.start(language: language, better: better, wsUrl: wsUrl)
    liveCaptionsActive = started
    syncAudioInputLoop()
    return started
  }

  func stopLiveCaptions() async {
    liveCaptionsActive = false
    syncAudioInputLoop()
    await liveCaptions.stop()
  }

  /// The orientation, shape and hinge state the mixer screen is sized for.
  /// While live all three are the ones locked in start().
  private func activeScreenShape() -> (orientation: OutputOrientation, shape: OutputShape, hinged: Bool) {
    let orientation = lockedOrientation ?? lastAppliedOrientation ?? currentOrientation()
    return (
      Self.outputOrientation(from: orientation),
      lockedShape ?? outputShape,
      lockedShape != nil ? lockedHinged : hinged
    )
  }

  /// The size of the mixer screen, and of the encoder (openConnection uses it too).
  private func activeScreenSize() -> CGSize {
    let active = activeScreenShape()
    let size = OutputShapePolicy.screenSize(
      width: configuration?.width ?? 1920,
      height: configuration?.height ?? 1080,
      orientation: active.orientation,
      shape: active.shape,
      hinged: active.hinged
    )
    return CGSize(width: size.width, height: size.height)
  }

  private func syncVideoMixerPipeline() async {
    guard let mixer else { return }
    let hasOverlays =
      chatBitmap != nil || captionsBitmap != nil || (watermarkVisible && Self.watermarkBitmap != nil)
    let active = activeScreenShape()
    // ponytail: the crop is taken at the capture resolution, so a 16:9 stream
    // from the book pose is the middle 1080x608 of a 1080x1920 frame, enlarged.
    // Capturing at 4K while a crop is active would keep full resolution.
    let cropsCapture = OutputShapePolicy.cropsCapture(
      orientation: active.orientation,
      shape: active.shape,
      hinged: active.hinged
    )
    // Passthrough would send the uncropped camera frame.
    let offscreen = hasOverlays || cropsCapture
    let targetSize = activeScreenSize()
    let screen = await mixer.screen
    await Task { @ScreenActor [weak self] in
      if !screen.isGPURendererEnabled {
        screen.isGPURendererEnabled = true
      }
      // Fill plus the centre-crop effect only while a crop is active. Without
      // one the camera object keeps the library default (fit) and no effect,
      // exactly the pipeline from before stream shapes existed.
      if cropsCapture {
        if let effect = self?.centreCropEffect {
          effect.screenSize = targetSize
        } else {
          let effect = CentreCropEffect(screenSize: targetSize)
          _ = screen.registerVideoEffect(effect)
          screen.videoTrackGravity = .resizeAspectFill
          self?.centreCropEffect = effect
        }
      } else if let effect = self?.centreCropEffect {
        _ = screen.unregisterVideoEffect(effect)
        screen.videoTrackGravity = .resizeAspect
        self?.centreCropEffect = nil
      }
      if screen.size != targetSize {
        screen.size = targetSize
      }
    }.value
    if videoMixerOffscreen != offscreen {
      videoMixerOffscreen = offscreen
      await mixer.setVideoMixerSettings(.init(mode: offscreen ? .offscreen : .passthrough))
    }
  }

  func capabilities() throws -> [String: Any] {
    let cameras = cameraCapabilities()
    let selected = try resolvedConfiguration(cameras)
    let audioInputs = AVAudioSession.sharedInstance().availableInputs ?? []
    if let audioInputID, !audioInputs.contains(where: { $0.uid == audioInputID }) {
      self.audioInputID = nil
    }
    configuration = selected
    return [
      "audioInputs": audioInputs.map { ["id": $0.uid, "name": $0.portName] },
      "cameras": cameras.map { camera in
        [
          "id": camera.position.id,
          "name": camera.name,
          "zoomLevels": camera.zoomLevels,
          "formats": camera.formats.map {
            [
              "fps": $0.frameRates,
              "height": $0.height,
              "stabilizationFps": $0.stabilizationFrameRates,
              "width": $0.width,
            ]
          },
        ]
      },
      "selectedAudioInputId": audioInputID ?? Self.defaultAudioInputID,
      "selectedZoom": selectedZoom,
      "selected": selected.dictionary,
    ]
  }

  func updateChatOverlay(messages: [[String: Any]], corner: String) async {
    chatGeneration += 1
    let generation = chatGeneration
    let visibleMessages = Array(messages.suffix(4))
    var images: [String: UIImage] = [:]
    let fragmentURLs = visibleMessages
      .flatMap { (($0["fragments"] as? [[String: Any]]) ?? []).prefix(32) }
      .compactMap { $0["url"] as? String }
    let badgeURLs = visibleMessages
      .flatMap {
        ((($0["sender"] as? [String: Any])?["badges"] as? [[String: Any]]) ?? []).prefix(4)
      }
      .compactMap { $0["url"] as? String }
    let urls = Array(Set(fragmentURLs + badgeURLs))
    for start in stride(from: 0, to: urls.count, by: 4) {
      guard generation == chatGeneration else { return }
      await withTaskGroup(of: (String, UIImage?).self) { group in
        for value in urls[start..<min(start + 4, urls.count)] {
          group.addTask { [weak self] in
            (value, await self?.loadChatImage(value))
          }
        }
        for await (value, image) in group {
          images[value] = image
        }
      }
    }
    guard generation == chatGeneration else {
      return
    }
    chatCorner = validChatCorner(corner) ? corner : "bottom-left"
    let rendered = await Task.detached(priority: .userInitiated) {
      Self.renderChatOverlay(messages: visibleMessages, images: images)?.cgImage
    }.value
    guard generation == chatGeneration else {
      return
    }
    chatBitmap = rendered
    await applyChatBitmap()
  }

  func clearChatOverlay() async {
    chatGeneration += 1
    chatBitmap = nil
    await applyChatBitmap()
  }

  func updateCaptionsOverlay(_ text: String) async {
    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmed.isEmpty {
      captionsBitmap = nil
    } else {
      captionsBitmap = await Task.detached(priority: .userInitiated) {
        Self.renderCaptionsOverlay(trimmed)?.cgImage
      }.value
    }
    await applyCaptionsBitmap()
  }

  func clearCaptionsOverlay() async {
    captionsBitmap = nil
    await applyCaptionsBitmap()
  }

  func setWatermark(_ visible: Bool) async {
    watermarkVisible = visible
    await applyWatermark()
  }

  /// Rendered once: the mark never changes, only its visibility and corner.
  nonisolated private static func renderWatermarkOverlay() -> UIImage? {
    let horizontalPadding: CGFloat = 14
    let verticalPadding: CGFloat = 8
    let attributes: [NSAttributedString.Key: Any] = [
      .font: UIFont.boldSystemFont(ofSize: 22),
      .foregroundColor: UIColor.white.withAlphaComponent(0.9),
    ]
    let text = "VISP \u{00B7} visp-stream.com" as NSString
    let textSize = text.size(withAttributes: attributes)
    let size = CGSize(
      width: ceil(textSize.width + horizontalPadding * 2),
      height: ceil(textSize.height + verticalPadding * 2)
    )
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    return UIGraphicsImageRenderer(size: size, format: format).image { context in
      context.cgContext.clear(CGRect(origin: .zero, size: size))
      UIColor.black.withAlphaComponent(0.5).setFill()
      UIBezierPath(roundedRect: CGRect(origin: .zero, size: size), cornerRadius: 10).fill()
      text.draw(at: CGPoint(x: horizontalPadding, y: verticalPadding), withAttributes: attributes)
    }
  }

  nonisolated private static func renderCaptionsOverlay(_ text: String) -> UIImage? {
    let maxWidth: CGFloat = 960
    let horizontalPadding: CGFloat = 28
    let verticalPadding: CGFloat = 16
    let attributes: [NSAttributedString.Key: Any] = [
      .font: UIFont.systemFont(ofSize: 36, weight: .semibold),
      .foregroundColor: UIColor.white,
    ]
    let clipped = String(text.prefix(180)) as NSString
    let textSize = clipped.boundingRect(
      with: CGSize(width: maxWidth - horizontalPadding * 2, height: 160),
      options: [.usesLineFragmentOrigin, .usesFontLeading],
      attributes: attributes,
      context: nil
    ).integral.size
    let size = CGSize(
      width: min(maxWidth, textSize.width + horizontalPadding * 2),
      height: textSize.height + verticalPadding * 2
    )
    guard size.width > 0, size.height > 0 else { return nil }
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    let renderer = UIGraphicsImageRenderer(size: size, format: format)
    return renderer.image { context in
      context.cgContext.clear(CGRect(origin: .zero, size: size))
      UIColor.black.withAlphaComponent(0.72).setFill()
      UIBezierPath(roundedRect: CGRect(origin: .zero, size: size), cornerRadius: 16).fill()
      clipped.draw(
        with: CGRect(
          x: horizontalPadding,
          y: verticalPadding,
          width: size.width - horizontalPadding * 2,
          height: textSize.height
        ),
        options: [.usesLineFragmentOrigin, .usesFontLeading],
        attributes: attributes,
        context: nil
      )
    }
  }

  private func loadChatImage(_ value: String) async -> UIImage? {
    guard
      let url = URL(string: value),
      url.scheme == "https",
      url.host == "static-cdn.jtvnw.net" || url.host == "files.kick.com"
    else {
      return nil
    }
    if let cached = Self.chatImageCache.object(forKey: url as NSURL) {
      return cached
    }
    do {
      var request = URLRequest(url: url)
      request.timeoutInterval = 5
      let (data, response) = try await URLSession.shared.data(for: request)
      guard
        data.count <= 1_500_000,
        (response as? HTTPURLResponse)?.statusCode == 200,
        let decoded = UIImage(data: data),
        let firstFrame = decoded.cgImage.map(UIImage.init(cgImage:))
      else {
        return nil
      }
      Self.chatImageCache.setObject(firstFrame, forKey: url as NSURL, cost: data.count)
      return firstFrame
    } catch {
      return nil
    }
  }

  nonisolated private static func renderChatOverlay(
    messages: [[String: Any]],
    images: [String: UIImage]
  ) -> UIImage? {
    guard !messages.isEmpty else {
      return nil
    }
    let width: CGFloat = 310
    let padding: CGFloat = 12
    let horizontalPadding: CGFloat = 14
    let rowGap: CGFloat = 6
    let bodyAttributes: [NSAttributedString.Key: Any] = [
      .font: UIFont.systemFont(ofSize: 17),
      .foregroundColor: UIColor.white,
    ]
    let paragraphStyle = NSMutableParagraphStyle()
    paragraphStyle.lineBreakMode = .byWordWrapping
    let rows = messages.map { message in
      let body = NSMutableAttributedString()
      for fragment in (message["fragments"] as? [[String: Any]] ?? []).prefix(32) {
        let text = String((fragment["text"] as? String ?? "").prefix(180))
        if fragment["type"] as? String == "emote", let url = fragment["url"] as? String,
           let image = images[url] {
          let attachment = NSTextAttachment(image: image)
          attachment.bounds = CGRect(x: 0, y: -3, width: 30, height: 30)
          body.append(NSAttributedString(attachment: attachment))
          body.append(NSAttributedString(string: "\u{2009}", attributes: bodyAttributes))
        } else {
          body.append(NSAttributedString(string: text, attributes: bodyAttributes))
        }
      }
      body.addAttribute(.paragraphStyle, value: paragraphStyle, range: NSRange(location: 0, length: body.length))
      let bodyHeight = max(
        28,
        ceil(
          body.boundingRect(
            with: CGSize(width: width - horizontalPadding * 2, height: .greatestFiniteMagnitude),
            options: [.usesLineFragmentOrigin, .usesFontLeading],
            context: nil
          ).height
        )
      )
      return (message: message, body: body, height: bodyHeight + 48)
    }
    let rowsHeight = rows.reduce(CGFloat.zero) { $0 + $1.height }
    let size = CGSize(
      width: width,
      height: padding * 2 + rowsHeight + rowGap * CGFloat(max(0, rows.count - 1))
    )
    // Scale 1 keeps the bitmap in video-canvas pixels; the device scale would triple it.
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    let renderer = UIGraphicsImageRenderer(size: size, format: format)
    return renderer.image { context in
      context.cgContext.clear(CGRect(origin: .zero, size: size))
      var y = padding
      for (message, body, rowHeight) in rows {
        let opacity = max(0, min(1, (message["opacity"] as? NSNumber)?.doubleValue ?? 1))
        context.cgContext.saveGState()
        context.cgContext.setAlpha(opacity)
        let row = CGRect(x: 0, y: y, width: width, height: rowHeight)
        UIColor.black.withAlphaComponent(0.68).setFill()
        UIBezierPath(roundedRect: row, cornerRadius: 14).fill()

        let sender = message["sender"] as? [String: Any]
        let senderName = String((sender?["name"] as? String ?? "viewer").prefix(64))
        let senderColor = UIColor(chatHex: sender?["color"] as? String) ?? .white
        var senderX: CGFloat = 14
        let provider = message["provider"] as? String
        let providerInitial = provider == "twitch" ? "T" : provider == "youtube" ? "Y" : "K"
        let providerBackground = provider == "twitch" ? "#9146FF" : provider == "youtube" ? "#FF0000" : "#53FC18"
        let providerForeground = provider == "kick" ? "#071005" : "#FFFFFF"
        drawChatChip(
          providerInitial,
          background: UIColor(chatHex: providerBackground)!,
          foreground: UIColor(chatHex: providerForeground)!,
          in: CGRect(x: senderX, y: y + 8, width: 20, height: 20)
        )
        senderX += 24
        for badge in ((sender?["badges"] as? [[String: Any]]) ?? []).prefix(4) {
          let label = String((badge["label"] as? String ?? "").prefix(24))
          if let url = badge["url"] as? String, let image = images[url] {
            image.draw(in: CGRect(x: senderX, y: y + 8, width: 20, height: 20))
          } else {
            drawChatChip(
              String(label.prefix(3)).uppercased(),
              background: chatBadgeColor(badge["type"] as? String),
              foreground: .white,
              in: CGRect(x: senderX, y: y + 8, width: 20, height: 20)
            )
          }
          senderX += 24
        }
        (senderName as NSString).draw(
          with: CGRect(x: senderX, y: y + 8, width: max(0, width - 14 - senderX), height: 24),
          options: [.truncatesLastVisibleLine, .usesLineFragmentOrigin],
          attributes: [.font: UIFont.boldSystemFont(ofSize: 18), .foregroundColor: senderColor],
          context: nil
        )

        let contentY = y + 38
        body.draw(
          with: CGRect(
            x: horizontalPadding,
            y: contentY,
            width: width - horizontalPadding * 2,
            height: rowHeight - 48
          ),
          options: [.usesLineFragmentOrigin, .usesFontLeading],
          context: nil
        )
        context.cgContext.restoreGState()
        y += rowHeight + rowGap
      }
    }
  }

  nonisolated private static func drawChatChip(
    _ label: String,
    background: UIColor,
    foreground: UIColor,
    in rect: CGRect
  ) {
    background.setFill()
    UIBezierPath(roundedRect: rect, cornerRadius: 5).fill()
    let attributes: [NSAttributedString.Key: Any] = [
      .font: UIFont.boldSystemFont(ofSize: label.count > 1 ? 8 : 11),
      .foregroundColor: foreground,
    ]
    let text = label as NSString
    let size = text.size(withAttributes: attributes)
    text.draw(
      at: CGPoint(x: rect.midX - size.width / 2, y: rect.midY - size.height / 2),
      withAttributes: attributes
    )
  }

  nonisolated private static func chatBadgeColor(_ type: String?) -> UIColor {
    let hex: String
    switch type {
    case "broadcaster": hex = "#E91916"
    case "moderator": hex = "#00AD03"
    case "vip": hex = "#E005B9"
    case "subscriber": hex = "#6441A5"
    case "founder": hex = "#C79A00"
    default: hex = "#53606E"
    }
    return UIColor(chatHex: hex)!
  }

  private func applyCaptionsBitmap() async {
    guard let mixer else {
      return
    }
    let bitmap = captionsBitmap
    let screen = await mixer.screen
    await Task { @ScreenActor [weak self] in
      guard let self else { return }
      let object: ImageScreenObject
      if let current = self.captionsScreenObject {
        object = current
      } else {
        object = ImageScreenObject()
        try? screen.addChild(object)
        self.captionsScreenObject = object
      }
      object.cgImage = bitmap
      object.size = bitmap.map { CGSize(width: CGFloat($0.width), height: CGFloat($0.height)) } ?? .zero
      object.isVisible = bitmap != nil
      object.layoutMargin = .init(top: 64, left: 64, bottom: 72, right: 64)
      object.horizontalAlignment = .center
      object.verticalAlignment = .bottom
      object.invalidateLayout()
    }.value
    await syncVideoMixerPipeline()
  }

  private func applyChatBitmap() async {
    guard let mixer else {
      return
    }
    let bitmap = chatBitmap
    let corner = chatCorner
    let screen = await mixer.screen
    await Task { @ScreenActor [weak self] in
      guard let self else { return }
      let object: ImageScreenObject
      if let current = self.chatScreenObject {
        object = current
      } else {
        object = ImageScreenObject()
        try? screen.addChild(object)
        self.chatScreenObject = object
      }
      object.cgImage = bitmap
      object.size = bitmap.map { CGSize(width: CGFloat($0.width), height: CGFloat($0.height)) } ?? .zero
      object.isVisible = bitmap != nil
      // Title-safe margin; also keeps the overlay visible when the aspect-fill preview crops edges.
      object.layoutMargin = .init(top: 64, left: 64, bottom: 64, right: 64)
      object.horizontalAlignment = corner.hasSuffix("right") ? .right : .left
      object.verticalAlignment = corner.hasPrefix("top") ? .top : .bottom
      object.invalidateLayout()
    }.value
    await applyWatermark()
    await syncVideoMixerPipeline()
  }

  private func applyWatermark() async {
    guard let mixer else {
      return
    }
    let bitmap = Self.watermarkBitmap
    let visible = watermarkVisible && bitmap != nil
    // Chat defaults to a bottom corner; when it sits top-right the mark steps aside.
    let dodgeChat = chatBitmap != nil && chatCorner == "top-right"
    if let last = lastWatermarkState, last.visible == visible, last.dodgeChat == dodgeChat {
      return
    }
    lastWatermarkState = (visible: visible, dodgeChat: dodgeChat)
    let screen = await mixer.screen
    await Task { @ScreenActor [weak self] in
      guard let self else { return }
      let object: ImageScreenObject
      if let current = self.watermarkScreenObject {
        object = current
      } else {
        object = ImageScreenObject()
        try? screen.addChild(object)
        self.watermarkScreenObject = object
      }
      object.cgImage = bitmap
      object.size = bitmap.map { CGSize(width: CGFloat($0.width), height: CGFloat($0.height)) } ?? .zero
      object.isVisible = visible
      object.layoutMargin = .init(top: 64, left: 64, bottom: 64, right: 64)
      object.horizontalAlignment = dodgeChat ? .left : .right
      object.verticalAlignment = .top
      object.invalidateLayout()
    }.value
    await syncVideoMixerPipeline()
  }

  private func validChatCorner(_ value: String) -> Bool {
    ["top-left", "top-right", "bottom-left", "bottom-right"].contains(value)
  }

  func configure(
    cameraID: String,
    width: Int,
    height: Int,
    frameRate: Int,
    maxVideoBitrateKbps: Int,
    bondingMode: String
  ) async throws {
    guard currentState == .idle || currentState == .error else {
      throw VispSrtFailure.configurationUnavailable
    }
    let cameras = cameraCapabilities()
    guard
      let position = AVCaptureDevice.Position(id: cameraID),
      let camera = cameras.first(where: { $0.position == position }),
      let format = camera.formats.first(where: { $0.width == width && $0.height == height }),
      format.frameRates.contains(frameRate)
    else {
      emit(.error, code: "configuration-unavailable", message: VispSrtFailure.configurationUnavailable.localizedDescription)
      throw VispSrtFailure.configurationUnavailable
    }
    let nextConfiguration = VideoConfiguration(
      frameRate: frameRate,
      height: height,
      position: position,
      width: width
    )
    let nextVideoBitrateCeiling = max(500, maxVideoBitrateKbps) * 1_000
    let nextBondingMode = ["srtla", "broadcast", "backup"].contains(bondingMode)
      ? bondingMode : "off"
    if mixer != nil,
       configuration == nextConfiguration,
       videoBitrateCeiling == nextVideoBitrateCeiling {
      self.bondingMode = nextBondingMode
      return
    }
    let previousZoom = selectedZoom
    if configuration?.position != position {
      selectedZoom = defaultZoom(camera.zoomLevels)
    }
    if let mixer {
      let previousConfiguration = configuration
      guard let device = captureDevice(position: position) else {
        throw VispSrtFailure.cameraUnavailable
      }
      do {
        preview.resetPreviewTiming()
        try await attachVideo(device, to: mixer, configuration: nextConfiguration)
        try await mixer.setFrameRate(Double(frameRate))
        configuration = nextConfiguration
        videoBitrateCeiling = nextVideoBitrateCeiling
        targetVideoBitrate = nextVideoBitrateCeiling
        self.bondingMode = nextBondingMode
        await syncVideoMixerPipeline()
        return
      } catch {
        selectedZoom = previousZoom
        if
          let previousConfiguration,
          let previousCamera = captureDevice(position: previousConfiguration.position)
        {
          try? await attachVideo(previousCamera, to: mixer, configuration: previousConfiguration)
          try? await mixer.setFrameRate(Double(previousConfiguration.frameRate))
        }
        throw VispSrtFailure.configurationUnavailable
      }
    }
    configuration = nextConfiguration
    videoBitrateCeiling = nextVideoBitrateCeiling
    targetVideoBitrate = nextVideoBitrateCeiling
    self.bondingMode = nextBondingMode
    await suspend()
    try await prepare()
  }

  func configureAudioInput(_ inputID: String) async throws {
    guard currentState == .idle || currentState == .error else {
      throw VispSrtFailure.configurationUnavailable
    }
    let selectedID = inputID == Self.defaultAudioInputID ? nil : inputID
    if let selectedID,
       AVAudioSession.sharedInstance().availableInputs?.contains(where: { $0.uid == selectedID }) != true {
      emit(.error, code: "audio-input-unavailable", message: VispSrtFailure.audioInputUnavailable.localizedDescription)
      throw VispSrtFailure.audioInputUnavailable
    }
    audioInputID = selectedID
    await suspend()
    try await prepare()
  }

  func switchCamera(_ cameraID: String) async throws {
    guard
      currentState != .stopping,
      currentState != .error,
      let mixer,
      let current = configuration,
      let position = AVCaptureDevice.Position(id: cameraID),
      position != current.position,
      let capability = cameraCapabilities().first(where: { $0.position == position }),
      capability.formats.contains(where: {
        $0.width == current.width &&
          $0.height == current.height &&
          $0.frameRates.contains(current.frameRate)
      }),
      let camera = captureDevice(position: position)
    else {
      if AVCaptureDevice.Position(id: cameraID) == configuration?.position {
        return
      }
      throw VispSrtFailure.configurationUnavailable
    }
    let previousZoom = selectedZoom
    do {
      preview.resetPreviewTiming()
      selectedZoom = defaultZoom(capability.zoomLevels)
      let next = VideoConfiguration(
        frameRate: current.frameRate,
        height: current.height,
        position: position,
        width: current.width
      )
      try await attachVideo(camera, to: mixer, configuration: next)
      configuration = next
    } catch {
      selectedZoom = previousZoom
      if let previous = captureDevice(position: current.position) {
        do {
          try await attachVideo(previous, to: mixer, configuration: current)
        } catch {
          emit(.error, code: "capture-failed", message: VispSrtFailure.cameraUnavailable.localizedDescription)
        }
      }
      throw VispSrtFailure.configurationUnavailable
    }
  }

  func setZoom(_ level: Double) throws {
    guard
      currentState != .preparing,
      currentState != .stopping,
      let device = videoDevice,
      let supported = nativeZoomLevels(for: device).first(where: { abs($0 - level) < 0.051 })
    else {
      throw VispSrtFailure.configurationUnavailable
    }
    try applyZoom(supported, to: device)
    selectedZoom = supported
  }

  func setImageStabilization(_ enabled: Bool) async throws {
    let previous = imageStabilizationEnabled
    imageStabilizationEnabled = enabled
    guard let mixer else {
      return
    }
    if enabled && !supportsImageStabilization(configuration) {
      imageStabilizationEnabled = previous
      throw VispSrtFailure.configurationUnavailable
    }
    do {
      try await mixer.configuration(video: 0) { video in
        video.preferredVideoStabilizationMode = enabled ? .standard : .off
      }
    } catch {
      imageStabilizationEnabled = previous
      throw error
    }
  }

  func setMuted(_ muted: Bool) async {
    audioMuted = muted
    guard let mixer else {
      return
    }
    var settings = await mixer.audioMixerSettings
    settings.isMuted = muted
    await mixer.setAudioMixerSettings(settings)
  }

  func setFocusPoint(x: Double, y: Double) throws {
    guard let device = videoDevice, x.isFinite, y.isFinite else {
      throw VispSrtFailure.configurationUnavailable
    }
    try device.lockForConfiguration()
    defer { device.unlockForConfiguration() }
    let mapped = PreviewPointPolicy.picturePoint(
      viewPoint: CGPoint(x: x, y: y),
      viewSize: bounds.size,
      pictureSize: activeScreenSize(),
      fit: previewFit
    )
    let point = CGPoint(x: min(1, max(0, mapped.x)), y: min(1, max(0, mapped.y)))
    if device.isFocusPointOfInterestSupported { device.focusPointOfInterest = point }
    if device.isFocusModeSupported(.autoFocus) { device.focusMode = .autoFocus }
    if device.isExposurePointOfInterestSupported { device.exposurePointOfInterest = point }
    if device.isExposureModeSupported(.continuousAutoExposure) {
      device.exposureMode = .continuousAutoExposure
    }
  }

  func setFocusExposureLocked(_ locked: Bool) throws {
    guard let device = videoDevice else { throw VispSrtFailure.configurationUnavailable }
    try device.lockForConfiguration()
    defer { device.unlockForConfiguration() }
    if locked {
      if device.isFocusModeSupported(.locked) { device.focusMode = .locked }
      if device.isExposureModeSupported(.locked) { device.exposureMode = .locked }
    } else {
      if device.isFocusModeSupported(.continuousAutoFocus) { device.focusMode = .continuousAutoFocus }
      if device.isExposureModeSupported(.continuousAutoExposure) { device.exposureMode = .continuousAutoExposure }
    }
  }

  func setExposureBias(_ bias: Double) throws {
    guard let device = videoDevice, bias.isFinite else {
      throw VispSrtFailure.configurationUnavailable
    }
    try device.lockForConfiguration()
    defer { device.unlockForConfiguration() }
    device.setExposureTargetBias(
      min(device.maxExposureTargetBias, max(device.minExposureTargetBias, Float(bias))),
      completionHandler: nil
    )
  }

  func setVideoBitrate(_ bitrateKbps: Int) async throws {
    guard let stream else {
      throw VispSrtFailure.configurationUnavailable
    }
    var settings = await stream.videoSettings
    targetVideoBitrate = min(videoBitrateCeiling, max(500_000, bitrateKbps * 1_000))
    settings.bitRate = targetVideoBitrate
    try await stream.setVideoSettings(settings)
  }

  /// SRT throws away a packet that is still missing once it is older than the
  /// negotiated latency, and the 120 ms protocol default is less than a phone
  /// uplink needs to retransmit a burst. Those drops cost picture twice: the
  /// relay never gets the data, and ABR reads the drops as congestion and winds
  /// the encoder down. Two seconds of glass-to-glass buys back both.
  private static let srtLatencyMilliseconds = 2_000
  private static let minimumSrtLatencyMilliseconds = 20

  /// SRTHaishinKit turns recognised query items into socket options, so this is
  /// how SRTO_LATENCY (milliseconds) gets set. The relay honours it without any
  /// change of its own: SRT negotiates the larger of the two sides' latencies.
  ///
  /// Low-latency mode puts a shorter window in the URL; it is kept when it is a
  /// sane millisecond value no longer than the standard window. Anything else
  /// (including FFmpeg-style microseconds pasted into a manual URL) is replaced.
  private func withSrtLatency(_ url: URL) -> URL {
    guard var components = URLComponents(url: url, resolvingAgainstBaseURL: false) else {
      return url
    }
    let parts = (components.percentEncodedQuery ?? "")
      .split(separator: "&", omittingEmptySubsequences: true)
      .map(String.init)
    if let requested = parts.first(where: { $0.hasPrefix("latency=") })
      .flatMap({ Int($0.dropFirst("latency=".count)) }),
      (Self.minimumSrtLatencyMilliseconds...Self.srtLatencyMilliseconds).contains(requested) {
      return url
    }
    let kept = parts.filter { !$0.hasPrefix("latency=") }
    components.percentEncodedQuery = (kept + ["latency=\(Self.srtLatencyMilliseconds)"])
      .joined(separator: "&")
    return components.url ?? url
  }

  func start(_ value: String) async throws {
    var url = try validatedURL(value)
    if bondingMode != "off",
       var components = URLComponents(url: url, resolvingAgainstBaseURL: false) {
      components.port = bondingMode == "srtla" ? 5000 : 8891
      if let bondedURL = components.url {
        url = bondedURL
      }
    }
    url = withSrtLatency(url)
    try await prepare()
    guard currentState != .live, currentState != .connecting, currentState != .reconnecting else {
      return
    }

    intentionalStop = false
    sessionGeneration += 1
    let generation = sessionGeneration
    backgroundStopErrorPending = false
    desiredURL = url
    retryPolicy.reset()
    lockedOrientation = currentOrientation()
    lockedShape = outputShape
    lockedHinged = hinged
    if let mixer, let lockedOrientation {
      lastAppliedOrientation = lockedOrientation
      await mixer.setVideoOrientation(lockedOrientation)
      await syncVideoMixerPipeline()
    }
    if backgroundCameraAccessEnabled, let mixer {
      _ = await pictureInPicture.activate(sourceView: preview, mixer: mixer)
    }

    emit(.connecting)
    do {
      try await openConnection(to: url, generation: generation)
    } catch {
      guard isCurrentSession(generation) else {
        return
      }
      beginRetries()
    }
  }

  func stop() async {
    intentionalStop = true
    sessionGeneration += 1
    retryPolicy.cancel()
    retryTask?.cancel()
    retryTask = nil
    stopStatsLoop()
    await pictureInPicture.deactivate(mixer: mixer)

    if currentState != .idle {
      emit(.stopping)
    }
    await closeConnection()
    UIApplication.shared.isIdleTimerDisabled = false
    desiredURL = nil
    lockedOrientation = nil
    lockedShape = nil
    if let mixer {
      let orientation = currentOrientation()
      lastAppliedOrientation = orientation
      await mixer.setVideoOrientation(orientation)
      await syncVideoMixerPipeline()
    }
    emit(.idle)
  }

  private func isCurrentSession(_ generation: Int) -> Bool {
    !intentionalStop && generation == sessionGeneration
  }

  private func openConnection(to url: URL, generation: Int) async throws {
    guard let mixer else {
      throw VispSrtFailure.cameraUnavailable
    }
    await closeConnection()

    let connection = SRTConnection(bondingMode: bondingMode)
    let stream = SRTStream(connection: connection)
    self.connection = connection
    self.stream = stream

    let configuration = try resolvedConfiguration()
    // The mixer screen's size, so the encoded stream is exactly what it draws.
    let size = activeScreenSize()

    do {
      try await stream.setVideoSettings(
        VideoCodecSettings(
          videoSize: size,
          // Keep the ABR target through reconnects. Starting again at the
          // ceiling can immediately overload the same weak uplink.
          bitRate: targetVideoBitrate,
          profileLevel: kVTProfileLevel_H264_Main_AutoLevel as String,
          maxKeyFrameIntervalDuration: 2,
          allowFrameReordering: false,
          isHardwareAcceleratedEnabled: true,
          expectedFrameRate: Float64(configuration.frameRate)
        )
      )
      try await stream.setAudioSettings(
        AudioCodecSettings(
          bitRate: 96_000,
          downmix: true,
          channelMap: [0],
          sampleRate: 48_000,
          format: .aac
        )
      )
      await stream.setExpectedMedias([.video, .audio])
      await mixer.addOutput(stream)
      try await connection.connect(url)
      guard isCurrentSession(generation) else {
        throw CancellationError()
      }
      await stream.publish()
      guard await connection.connected else {
        throw VispSrtFailure.connectionFailed
      }
      guard isCurrentSession(generation) else {
        throw CancellationError()
      }
    } catch {
      if isCurrentSession(generation) {
        await closeConnection()
        throw VispSrtFailure.connectionFailed
      }
      await discardStaleAttempt(connection: connection, stream: stream, mixer: mixer)
      throw CancellationError()
    }

    let cancellable = await connection.$connected
      .receive(on: DispatchQueue.main)
      .sink { [weak self] connected in
        guard !connected else {
          return
        }
        Task { @MainActor in
          await self?.handleUnexpectedDisconnect()
        }
      }
    guard isCurrentSession(generation) else {
      cancellable.cancel()
      await discardStaleAttempt(connection: connection, stream: stream, mixer: mixer)
      throw CancellationError()
    }
    connectionCancellable = cancellable

    UIApplication.shared.isIdleTimerDisabled = true
    startStatsLoop()
    // Each drop gets the full half minute, as on Android. Without this a long
    // IRL stream gave up after its fifth reconnect of the session.
    retryPolicy.reset()
    emit(.live)
  }

  /// Stopped (or restarted) while connecting: close this attempt's own
  /// connection, which stop() may already have dropped, and never touch a
  /// newer session's connection.
  private func discardStaleAttempt(
    connection: SRTConnection,
    stream: SRTStream,
    mixer: MediaMixer
  ) async {
    await mixer.removeOutput(stream)
    await stream.close()
    await connection.close()
    if self.connection === connection {
      stopStatsLoop()
      connectionCancellable?.cancel()
      connectionCancellable = nil
      self.stream = nil
      self.connection = nil
    }
  }

  private func closeConnection() async {
    stopStatsLoop()
    connectionCancellable?.cancel()
    connectionCancellable = nil
    if let mixer, let stream {
      await mixer.removeOutput(stream)
      await stream.close()
    }
    await connection?.close()
    stream = nil
    connection = nil
  }

  private func handleUnexpectedDisconnect() async {
    guard !intentionalStop, currentState == .live else {
      return
    }
    await closeConnection()
    beginRetries()
  }

  private func beginRetries() {
    retryTask?.cancel()
    let generation = sessionGeneration
    retryTask = Task { @MainActor [weak self] in
      guard let self else {
        return
      }
      while let retry = retryPolicy.next() {
        emit(.reconnecting, attempt: retry.attempt)
        do {
          try await Task.sleep(nanoseconds: retry.nanoseconds)
        } catch {
          return
        }
        guard isCurrentSession(generation), let desiredURL else {
          return
        }
        do {
          try await openConnection(to: desiredURL, generation: generation)
          return
        } catch {
          guard isCurrentSession(generation) else {
            return
          }
          continue
        }
      }
      guard isCurrentSession(generation) else {
        return
      }
      UIApplication.shared.isIdleTimerDisabled = false
      emit(.error, code: "connection-failed", message: VispSrtFailure.connectionFailed.localizedDescription)
    }
  }

  private func suspend() async {
    // First, before anything suspends: a replaced view must not detach the
    // outer screen after its successor attached it.
    if mixer != nil {
      await OuterScreenCoordinator.shared.detach()
    }
    stopAudioIsolationInputLoop()
    await stop()
    if let mixer {
      await mixer.stopRunning()
    }
    await Task { @ScreenActor [weak self] in
      self?.chatScreenObject = nil
      self?.captionsScreenObject = nil
      self?.watermarkScreenObject = nil
      self?.centreCropEffect = nil
    }.value
    mixer = nil
    videoDevice = nil
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }

  private func stopForBackgroundVideoUnavailable() async {
    guard currentState.backgroundAction(pictureInPictureActiveOrStarting: false) == .stopStreaming else {
      return
    }
    backgroundStopErrorPending = true
    await suspend()
    emit(
      .error,
      code: "background-video-unavailable",
      message: "The stream stopped because Picture in Picture could not continue."
    )
  }

  private func attachVideo(
    _ camera: AVCaptureDevice,
    to mixer: MediaMixer,
    configuration: VideoConfiguration
  ) async throws {
    let stabilizationEnabled = imageStabilizationEnabled
    try await mixer.attachVideo(camera) { video in
      guard let device = video.device else {
        throw VispSrtFailure.configurationUnavailable
      }
      let candidates = device.formats.filter {
          let dimensions = CMVideoFormatDescriptionGetDimensions($0.formatDescription)
          return dimensions.width == configuration.width &&
            dimensions.height == configuration.height &&
            $0.videoSupportedFrameRateRanges.contains(where: {
              $0.minFrameRate <= Double(configuration.frameRate) &&
                Double(configuration.frameRate) <= $0.maxFrameRate
            })
      }
      // Prefer a stabilizable format even while off so the live switch can turn it on.
      guard let format = candidates.first(where: {
        $0.isVideoStabilizationModeSupported(.standard)
      }) ?? candidates.first else {
        throw VispSrtFailure.configurationUnavailable
      }
      try device.lockForConfiguration()
      defer { device.unlockForConfiguration() }
      device.activeFormat = format
      let duration = CMTime(value: 1, timescale: CMTimeScale(configuration.frameRate))
      device.activeVideoMinFrameDuration = duration
      device.activeVideoMaxFrameDuration = duration
      video.preferredVideoStabilizationMode =
        stabilizationEnabled && format.isVideoStabilizationModeSupported(.standard)
          ? .standard
          : .off
    }
    let levels = nativeZoomLevels(for: camera)
    let zoom = levels.first(where: { abs($0 - selectedZoom) < 0.051 }) ?? defaultZoom(levels)
    try applyZoom(zoom, to: camera)
    videoDevice = camera
    selectedZoom = zoom
  }

  private func cameraCapabilities() -> [CameraCapability] {
    cameraCapabilityCache
  }

  private func discoverCameraCapabilities() -> [CameraCapability] {
    [AVCaptureDevice.Position.back, .front].compactMap { position in
      guard let device = captureDevice(position: position) else {
        return nil
      }
      var formats: [
        String: (
          width: Int,
          height: Int,
          frameRates: Set<Int>,
          stabilizationFrameRates: Set<Int>
        )
      ] = [:]
      for format in device.formats {
        let dimensions = CMVideoFormatDescriptionGetDimensions(format.formatDescription)
        let width = Int(dimensions.width)
        let height = Int(dimensions.height)
        guard
          width.isMultiple(of: 2),
          height.isMultiple(of: 2),
          max(width, height) <= 3840,
          min(width, height) >= 480
        else {
          continue
        }
        let frameRates = Set(
          format.videoSupportedFrameRateRanges.flatMap { range in
            let endpoints = [Int(range.minFrameRate.rounded()), Int(range.maxFrameRate.rounded())]
            return (Self.commonFrameRates + endpoints).filter {
              range.minFrameRate <= Double($0) && Double($0) <= range.maxFrameRate
            }
          }
        )
        guard !frameRates.isEmpty else {
          continue
        }
        let stabilizationFrameRates = format.isVideoStabilizationModeSupported(.standard)
          ? frameRates
          : []
        let key = "\(width)x\(height)"
        if let existing = formats[key] {
          formats[key] = (
            width,
            height,
            existing.frameRates.union(frameRates),
            existing.stabilizationFrameRates.union(stabilizationFrameRates)
          )
        } else {
          formats[key] = (width, height, frameRates, stabilizationFrameRates)
        }
      }
      return CameraCapability(
        formats: formats.values.map {
          CameraFormatCapability(
            frameRates: $0.frameRates.sorted(),
            height: $0.height,
            stabilizationFrameRates: $0.stabilizationFrameRates.sorted(),
            width: $0.width
          )
        }.sorted { $0.width * $0.height < $1.width * $1.height },
        name: position == .front ? "Front camera" : "Rear camera",
        position: position,
        zoomLevels: nativeZoomLevels(for: device)
      )
    }.filter { !$0.formats.isEmpty }
  }

  private func supportsImageStabilization(_ configuration: VideoConfiguration?) -> Bool {
    guard let configuration else {
      return false
    }
    return cameraCapabilities()
      .first(where: { $0.position == configuration.position })?
      .formats
      .first(where: {
        $0.width == configuration.width && $0.height == configuration.height
      })?
      .stabilizationFrameRates
      .contains(configuration.frameRate) == true
  }

  private func captureDevice(position: AVCaptureDevice.Position) -> AVCaptureDevice? {
    let deviceTypes: [AVCaptureDevice.DeviceType] = position == .back
      ? [.builtInTripleCamera, .builtInDualWideCamera, .builtInDualCamera, .builtInWideAngleCamera]
      : [.builtInWideAngleCamera]
    return deviceTypes.lazy.compactMap {
      AVCaptureDevice.default($0, for: .video, position: position)
    }.first
  }

  private func nativeZoomLevels(for device: AVCaptureDevice) -> [Double] {
    let multiplier = zoomDisplayMultiplier(for: device)
    var rawLevels = [device.minAvailableVideoZoomFactor, 1 / multiplier]
    rawLevels += device.virtualDeviceSwitchOverVideoZoomFactors.map { CGFloat($0.doubleValue) }
    rawLevels += device.formats.flatMap(\.secondaryNativeResolutionZoomFactors)
    let displayLevels = rawLevels
      .filter {
        device.minAvailableVideoZoomFactor <= $0 && $0 <= device.maxAvailableVideoZoomFactor
      }
      .map { (Double($0 * multiplier) * 10).rounded() / 10 }
      .filter { $0 > 0 }
    return Array(Set(displayLevels)).sorted()
  }

  private func zoomDisplayMultiplier(for device: AVCaptureDevice) -> CGFloat {
    if #available(iOS 18.0, *) {
      return device.displayVideoZoomFactorMultiplier
    }
    guard
      device.constituentDevices.first?.deviceType == .builtInUltraWideCamera,
      let firstSwitch = device.virtualDeviceSwitchOverVideoZoomFactors.first?.doubleValue,
      firstSwitch > 0
    else {
      return 1
    }
    return 1 / firstSwitch
  }

  private func defaultZoom(_ levels: [Double]) -> Double {
    levels.min(by: { abs($0 - 1) < abs($1 - 1) }) ?? 1
  }

  private func applyZoom(_ level: Double, to device: AVCaptureDevice) throws {
    let rawLevel = CGFloat(level) / zoomDisplayMultiplier(for: device)
    guard
      device.minAvailableVideoZoomFactor <= rawLevel,
      rawLevel <= device.maxAvailableVideoZoomFactor
    else {
      throw VispSrtFailure.configurationUnavailable
    }
    try device.lockForConfiguration()
    defer { device.unlockForConfiguration() }
    device.videoZoomFactor = rawLevel
  }

  private func resolvedConfiguration(_ cameras: [CameraCapability]? = nil) throws -> VideoConfiguration {
    let cameras = cameras ?? cameraCapabilities()
    if let configuration,
       let camera = cameras.first(where: { $0.position == configuration.position }),
       let format = camera.formats.first(where: {
         $0.width == configuration.width && $0.height == configuration.height
       }),
       format.frameRates.contains(configuration.frameRate) {
      return configuration
    }
    guard let camera = cameras.first(where: { $0.position == .back }) ?? cameras.first else {
      throw VispSrtFailure.cameraUnavailable
    }
    let format = camera.formats.first(where: { $0.width == 1920 && $0.height == 1080 }) ??
      camera.formats.first(where: { $0.width == 1280 && $0.height == 720 }) ?? camera.formats[0]
    return VideoConfiguration(
      frameRate: format.frameRates.contains(30) ? 30 : format.frameRates.last!,
      height: format.height,
      position: camera.position,
      width: format.width
    )
  }

  private func hasPermission(for mediaType: AVMediaType) async -> Bool {
    switch AVCaptureDevice.authorizationStatus(for: mediaType) {
    case .authorized:
      return true
    case .notDetermined:
      return await AVCaptureDevice.requestAccess(for: mediaType)
    default:
      return false
    }
  }

  private func validatedURL(_ value: String) throws -> URL {
    let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
    guard
      let components = URLComponents(string: trimmed),
      components.scheme?.lowercased() == "srt",
      components.host?.isEmpty == false,
      let port = components.port,
      (1...65_535).contains(port),
      components.queryItems?.first(where: { $0.name == "streamid" })?.value?.hasPrefix("publish:") == true,
      let url = URL(string: trimmed)
    else {
      emit(.error, code: "invalid-url", message: VispSrtFailure.invalidURL.localizedDescription)
      throw VispSrtFailure.invalidURL
    }
    return url
  }

  /// The orientation the stream is locked to while live, or the one start()
  /// would lock to now, named like `AVCaptureVideoOrientation`. Reads state
  /// only: never touches the session, the mixer or the applied orientation.
  func captureOrientation() -> String? {
    switch lockedOrientation ?? currentOrientation() {
    case .portrait: return "portrait"
    case .portraitUpsideDown: return "portraitUpsideDown"
    case .landscapeLeft: return "landscapeLeft"
    case .landscapeRight: return "landscapeRight"
    @unknown default: return nil
    }
  }

  private func currentOrientation() -> AVCaptureVideoOrientation {
    let interface = window?.windowScene.flatMap {
      DeviceUtil.videoOrientation(by: $0.interfaceOrientation)
    }
    let resolved = OutputOrientationPolicy.resolve(
      interface: interface.map(Self.outputOrientation(from:)),
      boundsLandscape: bounds.width > bounds.height && bounds != .zero,
      boundsPortrait: bounds.height > bounds.width,
      device: DeviceUtil.videoOrientation(by: UIDevice.current.orientation)
        .map(Self.outputOrientation(from:)),
      camera: hinged ? cameraOrientation() : nil,
      hinged: hinged
    )
    return Self.videoOrientation(from: resolved)
  }

  /// The attached camera's horizon-level orientation, from gravity and how
  /// that camera is mounted. Nil without a coordinator or a right-angle reading.
  private func cameraOrientation() -> OutputOrientation? {
    guard
      #available(iOS 17.0, *),
      let coordinator = rotationCoordinator as? AVCaptureDevice.RotationCoordinator
    else {
      return nil
    }
    let angle = Double(coordinator.videoRotationAngleForHorizonLevelCapture)
    // iOS 27 says per camera which rotation each orientation stands for; a
    // camera need not be mounted like the rear one (the open Duo's front
    // camera is 180 degrees off the fixed table).
    if #available(iOS 27.0, *),
       let perCamera = OutputOrientation(
         horizonLevelAngle: angle,
         uprightAngles: Self.uprightAngles(of: coordinator)
       )
    {
      return perCamera
    }
    return OutputOrientation(horizonLevelAngle: angle)
  }

  @available(iOS 27.0, *)
  private static func uprightAngles(
    of coordinator: AVCaptureDevice.RotationCoordinator
  ) -> CameraUprightAngles {
    func angle(_ orientation: AVCaptureVideoOrientation) -> Double {
      Double(coordinator.videoRotationAngleRelative(toDeviceOrientation: orientation))
    }
    return CameraUprightAngles(
      portrait: angle(.portrait),
      portraitUpsideDown: angle(.portraitUpsideDown),
      landscapeLeft: angle(.landscapeLeft),
      landscapeRight: angle(.landscapeRight)
    )
  }

  /// Drops the current rotation coordinator and, on a hinge device with a
  /// camera attached, starts one for that camera. It only reads the camera's
  /// attitude and never touches the capture session; a new reading goes
  /// through applyVideoOrientationIfNeeded(), which does nothing while live.
  private func replaceRotationCoordinator() {
    rotationObservation?.invalidate()
    rotationObservation = nil
    rotationCoordinator = nil
    guard hinged, let videoDevice, #available(iOS 17.0, *) else {
      return
    }
    let coordinator = AVCaptureDevice.RotationCoordinator(device: videoDevice, previewLayer: nil)
    // The KVO handler is not main-actor isolated; a main-actor closure is
    // Sendable, so the handler hops through it without capturing the view.
    let reapply: @MainActor () -> Void = { [weak self] in
      self?.applyVideoOrientationIfNeeded()
    }
    // .initial: an idle camera switch re-picks the orientation from the new
    // camera's first reading instead of waiting for the phone to move.
    rotationObservation = coordinator.observe(
      \.videoRotationAngleForHorizonLevelCapture,
      options: [.initial, .new]
    ) { _, _ in
      Task { @MainActor in reapply() }
    }
    rotationCoordinator = coordinator
  }

  private static func outputOrientation(from orientation: AVCaptureVideoOrientation)
    -> OutputOrientation
  {
    switch orientation {
    case .portrait: return .portrait
    case .portraitUpsideDown: return .portraitUpsideDown
    case .landscapeLeft: return .landscapeLeft
    case .landscapeRight: return .landscapeRight
    @unknown default: return .portrait
    }
  }

  private static func videoOrientation(from orientation: OutputOrientation)
    -> AVCaptureVideoOrientation
  {
    switch orientation {
    case .portrait: return .portrait
    case .portraitUpsideDown: return .portraitUpsideDown
    case .landscapeLeft: return .landscapeLeft
    case .landscapeRight: return .landscapeRight
    }
  }

  private func applyVideoOrientationIfNeeded() {
    guard lockedOrientation == nil, mixer != nil else {
      return
    }
    let orientation = currentOrientation()
    guard orientation != lastAppliedOrientation else {
      return
    }
    lastAppliedOrientation = orientation
    Task { @MainActor [weak self] in
      guard let self, let mixer = self.mixer, self.lockedOrientation == nil else {
        return
      }
      await mixer.setVideoOrientation(orientation)
      await self.syncVideoMixerPipeline()
    }
  }

  private func emit(
    _ state: StreamState,
    attempt: Int? = nil,
    code: String? = nil,
    message: String? = nil
  ) {
    currentState = state
    var payload: [String: Any] = ["state": state.rawValue]
    payload["attempt"] = attempt
    payload["code"] = code
    payload["message"] = message
    onStateChange(payload)
  }

  private func startStatsLoop() {
    stopStatsLoop()
    lastPktSndLossTotal = 0
    lastPktSndDropTotal = 0
    lastPktSentTotal = 0
    lastLinkDegraded = nil
    statsTask = Task { @MainActor [weak self] in
      while let self, !Task.isCancelled {
        await self.emitStats()
        try? await Task.sleep(nanoseconds: 1_000_000_000)
      }
    }
  }

  private func stopStatsLoop() {
    statsTask?.cancel()
    statsTask = nil
  }

  private func emitStats() async {
    guard currentState == .live, let connection, let stream else {
      return
    }
    guard let performance = await connection.performanceData else {
      return
    }
    let sentDelta = max(0, performance.pktSentTotal - lastPktSentTotal)
    let lossDelta = max(0, Int64(performance.pktSndLossTotal) - Int64(lastPktSndLossTotal))
    let dropDelta = max(0, Int64(performance.pktSndDropTotal) - Int64(lastPktSndDropTotal))
    lastPktSndDropTotal = performance.pktSndDropTotal
    lastPktSentTotal = performance.pktSentTotal
    lastPktSndLossTotal = performance.pktSndLossTotal
    let packetLossPct: Double
    if sentDelta + lossDelta > 0 {
      packetLossPct = 100.0 * Double(lossDelta) / Double(sentDelta + lossDelta)
    } else {
      packetLossPct = 0
    }
    let targetBitrateKbps = await stream.videoSettings.bitRate / 1_000
    let bitrateKbps = max(0, Int((performance.mbpsSendRate * 1_000).rounded()))
    let rttMs = max(0, Int(performance.msRTT.rounded()))
    let bonded = await connection.bondedLinkPerformance
    let links: [[String: Any]] = bonded.map { link in
      return [
        "id": String(link.id),
        "transport": link.token == 1 ? "cellular" : "wifi",
        "state": link.state,
        "rttMs": link.rttMs,
        "packetLossPct": link.packetLossPct,
        "bitrateKbps": link.bitrateKbps,
      ]
    }
    if bondingMode != "off" {
      let degraded = links.filter { $0["state"] as? String == "connected" }.count < 2
      if degraded != lastLinkDegraded {
        lastLinkDegraded = degraded
        if degraded {
          emit(.live, code: "link-degraded", message: "One bonded network link is unavailable.")
        } else {
          emit(.live, code: "links-restored")
        }
      }
    }
    onStats([
      "bitrateKbps": bitrateKbps,
      "targetBitrateKbps": targetBitrateKbps,
      "rttMs": rttMs,
      "packetLossPct": packetLossPct,
      "packetDropPct": sentDelta + dropDelta > 0
        ? 100.0 * Double(dropDelta) / Double(sentDelta + dropDelta) : 0,
      "sendQueueCongested": performance.msSndBuf >= 250,
      "links": links,
    ])
  }

  @objc private func orientationDidChange() {
    applyVideoOrientationIfNeeded()
  }

  @objc private func thermalStateDidChange() {
    guard currentState == .live else {
      return
    }
    switch ProcessInfo.processInfo.thermalState {
    case .serious, .critical:
      emit(
        .live,
        code: "thermal-warning",
        message: "Phone is too hot. Stop and choose Reliable 720p30 if heat persists."
      )
    case .fair, .nominal:
      emit(.live, code: "thermal-restored")
    @unknown default:
      break
    }
  }

  @objc private func didEnterBackground() {
    Task { @MainActor [weak self] in
      guard let self else {
        return
      }
      var pictureInPictureActive = pictureInPicture.isActiveOrStarting
      if !pictureInPictureActive,
         currentState.backgroundAction(pictureInPictureActiveOrStarting: false) == .stopStreaming {
        pictureInPictureActive = await pictureInPicture.waitForAutomaticStart()
      }
      guard UIApplication.shared.applicationState == .background else {
        return
      }
      switch currentState.backgroundAction(
        pictureInPictureActiveOrStarting: pictureInPictureActive
      ) {
      case .keepStreaming:
        return
      case .stopStreaming:
        await stopForBackgroundVideoUnavailable()
      case .suspend:
        await suspend()
      }
    }
  }

  private static let commonFrameRates = [15, 24, 25, 30, 50, 60, 120]
  private static let defaultAudioInputID = "default"
}

extension UIColor {
  convenience init?(chatHex: String?) {
    guard
      let chatHex,
      chatHex.range(of: "^#[0-9A-Fa-f]{6}$", options: .regularExpression) != nil,
      let value = Int(chatHex.dropFirst(), radix: 16)
    else {
      return nil
    }
    self.init(
      red: CGFloat((value >> 16) & 0xff) / 255,
      green: CGFloat((value >> 8) & 0xff) / 255,
      blue: CGFloat(value & 0xff) / 255,
      alpha: 1
    )
  }
}

private extension AVCaptureDevice.Position {
  init?(id: String) {
    switch id {
    case "back": self = .back
    case "front": self = .front
    default: return nil
    }
  }

  var id: String { self == .front ? "front" : "back" }
}

private extension VideoConfiguration {
  var dictionary: [String: Any] {
    ["cameraId": position.id, "fps": frameRate, "height": height, "width": width]
  }
}
