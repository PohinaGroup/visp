import Foundation

/// The text the Duo's outer screen shows, taken from the snapshot JS syncs for the Watch.
struct OuterScreenModel: Equatable {
  let stateLabel: String
  let elapsed: String?
  let audioTier: Int
  /// Newest last, at most five.
  let messages: [WatchChatMessage]

  static let empty = OuterScreenModel(stateLabel: "OFF AIR", elapsed: nil, audioTier: 0, messages: [])

  /// A missing or unreadable snapshot gives `empty`, so the screen shows the picture alone.
  static func make(from data: Data?, now: Date) -> OuterScreenModel {
    guard let data, let snapshot = try? WatchSnapshot.decode(data) else { return .empty }
    let stream = snapshot.stream
    let stateLabel = switch stream.state {
    case "live": "LIVE"
    case "reconnecting": "RECONNECTING"
    default: "OFF AIR"
    }
    return OuterScreenModel(
      stateLabel: stateLabel,
      elapsed: stream.state == "live" ? stream.liveStartedAt.map { formatElapsed(since: $0, now: now) } : nil,
      audioTier: stream.audioTier,
      messages: snapshot.chat.hidden == true ? [] : Array(snapshot.chat.messages.suffix(5))
    )
  }

  /// `H:MM:SS`, the same as `formatElapsed` in `stream-camera-controls.tsx`.
  private static func formatElapsed(since startMilliseconds: Double, now: Date) -> String {
    let seconds = Int(max(0, now.timeIntervalSince1970 - startMilliseconds / 1_000))
    return String(format: "%d:%02d:%02d", seconds / 3_600, seconds / 60 % 60, seconds % 60)
  }
}
