import Foundation
import Testing
@testable import VispSrtPolicy

private func snapshot(state: String, liveStartedAt: Double?, messages: Int, audioTier: Int = 2, chatHidden: Bool? = nil) throws -> Data {
  try JSONEncoder().encode(WatchSnapshot(
    version: WatchSnapshot.supportedVersion,
    updatedAt: 0,
    stream: WatchStreamSnapshot(
      state: state, liveStartedAt: liveStartedAt, audioTier: audioTier,
      width: nil, height: nil, fps: nil, message: nil, reconnectAttempt: nil
    ),
    chat: WatchChatSnapshot(
      statuses: [:],
      messages: (0..<messages).map {
        WatchChatMessage(id: String($0), provider: "twitch", senderName: "viewer", senderColor: "#ffffff", badges: [], text: "hi")
      },
      hidden: chatHidden
    ),
    viewers: nil,
    obs: nil
  ))
}

@Test func showsLiveWithElapsedTime() throws {
  let data = try snapshot(state: "live", liveStartedAt: 1_000_000, messages: 0)
  let model = OuterScreenModel.make(from: data, now: Date(timeIntervalSince1970: 1_000 + 2_527))
  #expect(model.stateLabel == "LIVE")
  #expect(model.elapsed == "0:42:07")
}

@Test func elapsedTimeFloorsClampsAndKeepsHoursUnpadded() throws {
  let data = try snapshot(state: "live", liveStartedAt: 1_000_000, messages: 0)
  func elapsed(_ now: Double) -> String? {
    OuterScreenModel.make(from: data, now: Date(timeIntervalSince1970: now)).elapsed
  }
  #expect(elapsed(999) == "0:00:00")
  #expect(elapsed(1_059.9) == "0:00:59")
  #expect(elapsed(1_000 + 36_000 + 61) == "10:01:01")
}

@Test func onlyALiveStreamWithAStartTimeHasElapsedTime() throws {
  #expect(OuterScreenModel.make(from: try snapshot(state: "live", liveStartedAt: nil, messages: 0), now: .now).elapsed == nil)
  #expect(OuterScreenModel.make(from: try snapshot(state: "reconnecting", liveStartedAt: 0, messages: 0), now: .now).elapsed == nil)
}

@Test func copiesTheAudioTier() throws {
  let model = OuterScreenModel.make(from: try snapshot(state: "live", liveStartedAt: 0, messages: 0, audioTier: 3), now: .now)
  #expect(model.audioTier == 3)
}

@Test func keepsTheNewestFiveMessages() throws {
  let model = OuterScreenModel.make(from: try snapshot(state: "live", liveStartedAt: 0, messages: 8), now: .now)
  #expect(model.messages.map(\.id) == ["3", "4", "5", "6", "7"])
}

@Test func reconnectingAndIdleLabels() throws {
  #expect(OuterScreenModel.make(from: try snapshot(state: "reconnecting", liveStartedAt: 0, messages: 0), now: .now).stateLabel == "RECONNECTING")
  #expect(OuterScreenModel.make(from: try snapshot(state: "idle", liveStartedAt: nil, messages: 0), now: .now).stateLabel == "OFF AIR")
}

@Test func undecodableOrMissingSnapshotsGiveTheEmptyModel() {
  #expect(OuterScreenModel.make(from: nil, now: .now) == .empty)
  #expect(OuterScreenModel.make(from: Data("{\"version\":2}".utf8), now: .now) == .empty)
}

@Test func hiddenChatGivesNoMessages() throws {
  let data = try snapshot(state: "live", liveStartedAt: 0, messages: 3, chatHidden: true)
  #expect(OuterScreenModel.make(from: data, now: .now).messages.isEmpty)
}

@Test func visibleOrUnmarkedChatKeepsMessages() throws {
  let visible = try snapshot(state: "live", liveStartedAt: 0, messages: 2, chatHidden: false)
  #expect(OuterScreenModel.make(from: visible, now: .now).messages.count == 2)

  // The encoder drops a nil `hidden`, so this is JSON without the key.
  let unmarked = try snapshot(state: "live", liveStartedAt: 0, messages: 2)
  #expect(!String(decoding: unmarked, as: UTF8.self).contains("hidden"))
  #expect(OuterScreenModel.make(from: unmarked, now: .now).messages.count == 2)
}
