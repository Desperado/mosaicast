import Foundation
#if os(iOS)
import WidgetKit
import ActivityKit
#endif

private final class NoRedirect: NSObject, URLSessionTaskDelegate {
  func urlSession(_ session: URLSession, task: URLSessionTask,
                  willPerformHTTPRedirection response: HTTPURLResponse,
                  newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
    completionHandler(nil)
  }
}

actor ReceiverControl {
  static let shared = ReceiverControl()
  private var busy = false
  private let sessionOptions: URLSessionConfiguration
  init(options: URLSessionConfiguration = .ephemeral) { sessionOptions = options }
  private typealias Object = [String: Any]
  private var configuration: String? { WidgetsStorage.getString(forKey: "mosaicast.receiver") }

  func handle(_ target: String) async {
    guard !busy, let raw = configuration,
          let config = try? JSONSerialization.jsonObject(with: Data(raw.utf8)) as? Object,
          let buttons = config["buttons"] as? [String: String],
          let key = buttons.first(where: { $0.value == target })?.key,
          ["previous", "toggle", "next"].contains(key),
          let host = config["host"] as? String, let input = config["input"] as? String else { return }
    busy = true
    defer { busy = false }
    let cd = config["cd"] as? Object
    let route = cd == nil ? "netusb" : "cd"
    let options = sessionOptions
    options.timeoutIntervalForResource = 2
    options.urlCache = nil
    options.httpCookieStorage = nil
    options.urlCredentialStorage = nil
    let session = URLSession(configuration: options, delegate: NoRedirect(), delegateQueue: nil)
    defer { session.invalidateAndCancel() }
    func request(_ path: String) async throws -> Object {
      guard let url = URL(string: "http://\(host)/YamahaExtendedControl/v1/\(path)") else { throw URLError(.badURL) }
      let (bytes, response) = try await session.bytes(from: url)
      var data = Data()
      for try await byte in bytes {
        guard data.count < 262144 else { throw URLError(.dataLengthExceedsMaximum) }
        data.append(byte)
      }
      guard (response as? HTTPURLResponse)?.statusCode == 200,
            let result = try JSONSerialization.jsonObject(with: data) as? Object,
            result["response_code"] as? Int == 0 else { throw URLError(.badServerResponse) }
      return result
    }
    func valid(_ info: Object) -> Bool {
      if let cd {
        return info["device_status"] as? String == "ready" &&
          info["total_tracks"] as? Int == cd["count"] as? Int &&
          info["disc_time"] as? Int == cd["seconds"] as? Int
      }
      return info["input"] as? String == input
    }
    guard let status = try? await request("main/getStatus"), status["power"] as? String == "on",
          status["input"] as? String == input,
          let before = try? await request(route + "/getPlayInfo"), valid(before),
          let playback = before["playback"] as? String, ["play", "pause", "stop"].contains(playback),
          raw == configuration else { return }
    let action = key == "toggle" ? (playback == "play" ? "pause" : "play") : key
    // A lost response can still mean success. Only read back, never resend.
    _ = try? await request(route + "/setPlayback?playback=" + action)
    try? await Task.sleep(nanoseconds: key == "toggle" ? 300_000_000 : 850_000_000)
    guard let info = try? await request(route + "/getPlayInfo"), valid(info), raw == configuration,
          let state = info["playback"] as? String else { return }
    let playing = state == "play"
    let number = info["track_number"] as? Int ?? 0
    let songs = config["songs"] as? [Object] ?? []
    let song = number > 0 && number <= songs.count ? songs[number - 1] : nil
    let title = song?["title"] as? String ?? info["track"] as? String ?? ""
    let duration = song?["duration"] as? Int ?? info["total_time"] as? Int ?? 0
    func update(_ original: Object) -> Object? {
      guard original["buttons"] as? [String: String] == buttons else { return nil }
      var card = original
      card["playing"] = playing
      card["status"] = config[playing ? "playing" : state == "pause" ? "paused" : "stopped"]
      var labels = original["labels"] as? [String: String] ?? [:]
      labels["toggle"] = config[playing ? "pause" : "play"] as? String
      card["labels"] = labels
      if let song {
        card["artist"] = String([song["artist"], config["album"]].compactMap { $0 as? String }.joined(separator: " · ").prefix(120))
      } else {
        let detail = ["artist", "album"].compactMap { info[$0] as? String }.filter { !$0.isEmpty }.joined(separator: " · ")
        let artist = String(detail.prefix(120))
        if cd == nil && (String(title.prefix(120)) != original["title"] as? String || artist != original["artist"] as? String) {
          card["cover"] = nil
        }
        card["artist"] = artist
      }
      card["title"] = title.isEmpty ? (cd == nil ? "Mosaicast" : "CD · \(number) / \(info["total_tracks"] as? Int ?? 0)") : String(title.prefix(120))
      card["start"] = nil
      card["end"] = nil
      if playing, let elapsed = info["play_time"] as? Int, elapsed >= 0, duration > elapsed, duration <= 86400 {
        let start = Int(Date().timeIntervalSince1970 * 1000) - elapsed * 1000
        card["start"] = start
        card["end"] = start + duration * 1000
      }
      return card
    }
    let timeline = "__expo_widgets_MosaicastPlayer_timeline"
    if var entries = WidgetsStorage.getArray(forKey: timeline) as? [Object],
       let props = entries.first?["props"] as? Object, let next = update(props) {
      entries[0]["props"] = next
      WidgetsStorage.set(entries, forKey: timeline)
      #if os(iOS)
      WidgetCenter.shared.reloadTimelines(ofKind: "MosaicastPlayer")
      #endif
    }
    #if os(iOS)
    for activity in Activity<LiveActivityAttributes>.activities {
      let old = activity.content.state
      guard old.name == "MosaicastListening", let props = old.props,
            let card = try? JSONSerialization.jsonObject(with: Data(props.utf8)) as? Object,
            let next = update(card), let data = try? JSONSerialization.data(withJSONObject: next) else { continue }
      let newState = LiveActivityAttributes.ContentState(name: old.name, props: String(decoding: data, as: UTF8.self))
      await activity.update(ActivityContent(state: newState, staleDate: Date().addingTimeInterval(30)))
    }
    #endif
  }
}
