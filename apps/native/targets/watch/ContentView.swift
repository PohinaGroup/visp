import SwiftUI

struct ContentView: View {
  @ObservedObject var session: WatchSessionModel

  var body: some View {
    TabView {
      ViewfinderView(
        frame: session.frame,
        snapshot: session.snapshot,
        isReachable: session.isReachable
      )
      ChatView(snapshot: session.snapshot, isReachable: session.isReachable)
      HealthView(snapshot: session.snapshot, isReachable: session.isReachable)
      ScenesView(session: session)
    }
    .tabViewStyle(.verticalPage)
  }
}

private struct ScenesView: View {
  @ObservedObject var session: WatchSessionModel

  var body: some View {
    if !session.isReachable {
      PhoneUnavailableView()
    } else if session.snapshot == nil {
      ProgressView("Syncing")
    } else if session.snapshot?.obs?.configured != true {
      VStack(spacing: 8) {
        Image(systemName: "rectangle.connected.to.line.below")
          .font(.title2)
        Text("Pair OBS in VISP")
          .font(.headline)
          .multilineTextAlignment(.center)
      }
    } else if session.snapshot?.obs?.connected != true {
      VStack(spacing: 8) {
        Image(systemName: "display.trianglebadge.exclamationmark")
          .font(.title2)
        Text("OBS offline")
          .font(.headline)
      }
    } else if let obs = session.snapshot?.obs, obs.scenes.isEmpty {
      ProgressView("Waiting for scenes")
    } else if let obs = session.snapshot?.obs {
      ScrollView {
        LazyVStack(spacing: 5) {
          Text("OBS scenes")
            .font(.headline)
          if let error = session.sceneCommandError {
            Text(error)
              .font(.caption2)
              .foregroundStyle(.red)
              .multilineTextAlignment(.center)
          } else if let scene = session.busyScene {
            ProgressView("Switching to \(scene)")
              .font(.caption2)
          } else if let scene = session.requestedScene {
            Text("Requested \(scene)")
              .font(.caption2)
              .foregroundStyle(.green)
          } else if obs.pending {
            ProgressView("Waiting for OBS")
              .font(.caption2)
          }
          ForEach(obs.scenes, id: \.self) { scene in
            Button {
              session.setScene(scene)
            } label: {
              HStack {
                Text(scene)
                  .lineLimit(2)
                Spacer(minLength: 4)
                if scene == obs.currentScene {
                  Image(systemName: "checkmark")
                    .foregroundStyle(.green)
                }
              }
            }
            .disabled(
              obs.pending || session.busyScene != nil || session.requestedScene != nil
            )
            .accessibilityLabel(
              scene == obs.currentScene ? "\(scene), current scene" : "Switch to \(scene)"
            )
          }
        }
      }
    }
  }
}

private struct ViewfinderView: View {
  let frame: UIImage?
  let snapshot: WatchSnapshot?
  let isReachable: Bool

  var body: some View {
    if !isReachable {
      PhoneUnavailableView()
    } else if let frame {
      Image(uiImage: frame)
        .resizable()
        .scaledToFit()
        .overlay(alignment: .topLeading) {
          if let state = snapshot?.stream.state {
            Circle()
              .fill(statePresentation(state).color)
              .frame(width: 8, height: 8)
              .padding(4)
              .accessibilityLabel(statePresentation(state).label)
          }
        }
        .accessibilityLabel("Camera preview")
    } else {
      ProgressView("Waiting for video")
    }
  }
}

private struct PhoneUnavailableView: View {
  var body: some View {
    VStack(spacing: 8) {
      Image(systemName: "iphone.slash")
        .font(.title2)
      Text("Open VISP on iPhone")
        .font(.headline)
        .multilineTextAlignment(.center)
      Text("Live data is unavailable")
        .font(.caption2)
        .foregroundStyle(.secondary)
    }
    .accessibilityElement(children: .combine)
  }
}

private struct ChatView: View {
  let snapshot: WatchSnapshot?
  let isReachable: Bool

  private var connectedProviders: [String] {
    snapshot?.chat.statuses
      .filter { $0.value == "connected" }
      .map(\.key)
      .sorted() ?? []
  }

  var body: some View {
    if !isReachable {
      PhoneUnavailableView()
    } else if snapshot == nil {
      ProgressView("Syncing")
    } else if connectedProviders.isEmpty {
      VStack(spacing: 8) {
        Image(systemName: "bubble.left.and.exclamationmark.bubble.right")
          .font(.title2)
        Text("Chat disconnected")
          .font(.headline)
      }
      .accessibilityElement(children: .combine)
    } else if snapshot?.chat.messages.isEmpty != false {
      VStack(spacing: 8) {
        providerBadges
        Text("Waiting for chat")
          .font(.headline)
      }
      .accessibilityElement(children: .combine)
    } else {
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 5) {
          providerBadges
          ForEach(Array((snapshot?.chat.messages ?? []).reversed())) { message in
            VStack(alignment: .leading, spacing: 1) {
              HStack(spacing: 4) {
                platformChip(message.provider)
                ForEach(Array(message.badges.enumerated()), id: \.offset) { _, badge in
                  badgeChip(badge)
                }
                Text(message.senderName)
                  .font(.caption2.bold())
                  .foregroundStyle(Color.chat(message.senderColor))
                  .lineLimit(1)
                Spacer(minLength: 2)
              }
              Text(message.text)
                .font(.caption)
                .lineLimit(2)
            }
            .accessibilityElement(children: .combine)
            .accessibilityLabel("\(message.senderName), \(message.text)")
          }
        }
      }
    }
  }

  private var providerBadges: some View {
    HStack(spacing: 5) {
      ForEach(connectedProviders, id: \.self) { provider in
        Text(providerPresentation(provider).label)
          .font(.caption2.bold())
          .foregroundStyle(providerPresentation(provider).accent)
      }
    }
  }

  private func platformChip(_ provider: String) -> some View {
    let presentation = providerPresentation(provider)
    return Text(presentation.initial)
      .font(.system(size: 8, weight: .black))
      .foregroundStyle(Color.chat(presentation.foreground))
      .frame(width: 14, height: 14)
      .background(Color.chat(presentation.background))
      .clipShape(RoundedRectangle(cornerRadius: 4))
  }

  private func badgeChip(_ label: String) -> some View {
    Text(String(label.prefix(3)).uppercased())
      .font(.system(size: 7, weight: .black))
      .foregroundStyle(.white)
      .padding(.horizontal, 2)
      .frame(minWidth: 14, minHeight: 14)
      .background(Color.chat(badgeColor(label)))
      .clipShape(RoundedRectangle(cornerRadius: 4))
      .accessibilityLabel(label)
  }

  private func badgeColor(_ label: String) -> String {
    switch label.lowercased() {
    case "broadcaster": return "#E91916"
    case "moderator": return "#00AD03"
    case "vip": return "#E005B9"
    case "subscriber": return "#6441A5"
    case "founder": return "#C79A00"
    default: return "#53606E"
    }
  }
}

private struct HealthView: View {
  let snapshot: WatchSnapshot?
  let isReachable: Bool

  private func isTicking(_ stream: WatchStreamSnapshot) -> Bool {
    ["live", "reconnecting", "stopping"].contains(stream.state) && stream.liveStartedAt != nil
  }

  var body: some View {
    if !isReachable {
      PhoneUnavailableView()
    } else if let stream = snapshot?.stream {
      if isTicking(stream) {
        TimelineView(.periodic(from: .now, by: 1)) { timeline in
          healthContent(stream, now: timeline.date)
        }
      } else {
        healthContent(stream, now: nil)
      }
    } else {
      ProgressView("Syncing")
    }
  }

  @ViewBuilder
  private func healthContent(_ stream: WatchStreamSnapshot, now: Date?) -> some View {
    VStack(spacing: 5) {
      Image(systemName: statePresentation(stream.state).icon)
        .font(.title2)
        .foregroundStyle(statePresentation(stream.state).color)
      Text(statePresentation(stream.state).label)
        .font(.headline)
      if let now, let elapsed = elapsed(stream, at: now) {
        Text(elapsed)
          .font(.system(.title3, design: .monospaced, weight: .semibold))
      }
      if let viewers = snapshot?.viewers, !viewers.isEmpty {
        viewerCounts(viewers)
      }
      audioMeter(stream.audioTier)
      if let width = stream.width, let height = stream.height, let fps = stream.fps {
        Text("\(width)×\(height) · \(fps) fps")
          .font(.caption2)
          .foregroundStyle(.secondary)
      }
      if let detail = stream.message ?? stream.reconnectAttempt.map({ "Attempt \($0) of 3" }) {
        Text(detail)
          .font(.caption2)
          .foregroundStyle(stream.state == "error" ? .red : .secondary)
          .lineLimit(2)
          .multilineTextAlignment(.center)
      }
    }
    .accessibilityElement(children: .combine)
  }

  private func audioMeter(_ tier: Int) -> some View {
    HStack(alignment: .bottom, spacing: 3) {
      Image(systemName: "mic.fill")
        .font(.caption2)
      ForEach(1...3, id: \.self) { bar in
        Capsule()
          .fill(bar <= tier ? Color.green : Color.secondary.opacity(0.3))
          .frame(width: 4, height: CGFloat(4 + bar * 3))
      }
    }
    .accessibilityLabel("Microphone level \(tier) of 3")
  }

  private func viewerCounts(_ viewers: [WatchViewerCount]) -> some View {
    HStack(spacing: 6) {
      ForEach(viewers) { viewer in
        let presentation = providerPresentation(viewer.provider)
        HStack(spacing: 2) {
          Text(presentation.initial)
            .font(.system(size: 7, weight: .black))
            .foregroundStyle(Color.chat(presentation.foreground))
            .frame(width: 12, height: 12)
            .background(Color.chat(presentation.background))
            .clipShape(RoundedRectangle(cornerRadius: 3))
          Text(viewer.count.map(String.init) ?? "—")
            .font(.system(.caption2, design: .monospaced, weight: .bold))
        }
      }
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(
      viewers.map {
        "\(providerPresentation($0.provider).label) \($0.count.map(String.init) ?? "unavailable") viewers"
      }.joined(separator: ", ")
    )
  }

  private func elapsed(_ stream: WatchStreamSnapshot, at now: Date) -> String? {
    guard
      ["live", "reconnecting", "stopping"].contains(stream.state),
      let startedAt = stream.liveStartedAt
    else { return nil }
    let seconds = max(0, Int(now.timeIntervalSince1970 - startedAt / 1_000))
    return String(format: "%02d:%02d:%02d", seconds / 3_600, seconds / 60 % 60, seconds % 60)
  }

}

private func providerPresentation(
  _ provider: String
) -> (label: String, initial: String, foreground: String, background: String, accent: Color) {
  switch provider {
  case "twitch": return ("Twitch", "T", "#FFFFFF", "#9146FF", .purple)
  case "youtube": return ("YouTube", "Y", "#FFFFFF", "#FF0000", .red)
  default: return ("Kick", "K", "#071005", "#53FC18", .green)
  }
}

private func statePresentation(_ state: String) -> (label: String, icon: String, color: Color) {
  switch state {
  case "live": return ("Live", "dot.radiowaves.left.and.right", .green)
  case "preparing": return ("Starting camera", "camera.fill", .blue)
  case "connecting": return ("Connecting", "network", .yellow)
  case "reconnecting": return ("Reconnecting", "arrow.clockwise", .orange)
  case "stopping": return ("Stopping", "stop.circle.fill", .orange)
  case "error": return ("Offline", "exclamationmark.triangle.fill", .red)
  default: return ("Ready", "checkmark.circle.fill", .secondary)
  }
}

private extension Color {
  static func chat(_ hex: String) -> Color {
    guard
      hex.count == 7,
      hex.first == "#",
      let value = UInt64(hex.dropFirst(), radix: 16)
    else { return .primary }
    return Color(
      .sRGB,
      red: Double((value >> 16) & 0xFF) / 255,
      green: Double((value >> 8) & 0xFF) / 255,
      blue: Double(value & 0xFF) / 255,
      opacity: 1
    )
  }
}
