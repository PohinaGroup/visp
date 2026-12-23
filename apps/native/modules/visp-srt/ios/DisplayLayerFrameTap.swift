@preconcurrency import AVFoundation
import HaishinKit

/// Shows the mixer's program picture on a sample buffer display layer. Shared by
/// picture-in-picture and the Duo's outer screen; each has its own tap and layer.
final class DisplayLayerFrameTap: MediaMixerOutput, @unchecked Sendable {
  let videoTrackId: UInt8? = UInt8.max
  let audioTrackId: UInt8? = nil

  private let layer: AVSampleBufferDisplayLayer
  private let dropsWhenNotReady: Bool

  /// `dropsWhenNotReady` skips frames the layer has no room for, so a slow
  /// display never holds on to camera buffers. Picture-in-picture leaves it off
  /// and queues every frame, as it always has.
  init(layer: AVSampleBufferDisplayLayer, dropsWhenNotReady: Bool = false) {
    self.layer = layer
    self.dropsWhenNotReady = dropsWhenNotReady
  }

  func mixer(_ mixer: MediaMixer, didOutput sampleBuffer: CMSampleBuffer) {
    if layer.status == .failed {
      layer.flush()
    }
    if dropsWhenNotReady, !layer.isReadyForMoreMediaData {
      return
    }
    layer.enqueue(sampleBuffer)
  }

  func selectTrack(_ id: UInt8?, mediaType: CMFormatDescription.MediaType) async {}

  func mixer(_ mixer: MediaMixer, didOutput buffer: AVAudioPCMBuffer, when: AVAudioTime) {}
}
