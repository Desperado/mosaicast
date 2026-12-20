import Foundation

enum WidgetsStorage {
  static var config = ""
  static var timeline = [[String: Any]]()
  static func getString(forKey key: String) -> String? { config }
  static func getArray(forKey key: String) -> [Any]? { timeline }
  static func set(_ entries: [[String: Any]], forKey key: String) { timeline = entries }
}

final class Fixture: URLProtocol {
  static var writes = [String]()
  static var input = "deezer"
  static var playback = "play"
  static var number = 1
  override class func canInit(with request: URLRequest) -> Bool { true }
  override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
  override func stopLoading() {}
  override func startLoading() {
    let url = request.url!
    var reply: [String: Any] = ["response_code": 0, "input": Self.input]
    switch url.lastPathComponent {
    case "getStatus": reply["power"] = "on"
    case "getPlayInfo":
      reply["playback"] = Self.playback
      reply["track"] = "Track"
      reply["device_status"] = "ready"
      reply["disc_time"] = 200
      reply["total_tracks"] = 2
      reply["track_number"] = Self.number
    case "setPlayback":
      Self.writes.append(url.pathComponents.suffix(2).joined(separator: "/") + "?" + url.query!)
      if url.query == "playback=next" { Self.number += 1 }
      else { Self.playback = Self.playback == "play" ? "pause" : "play" }
      // Simulate delivery followed by a lost acknowledgement.
      client!.urlProtocol(self, didFailWithError: URLError(.timedOut))
      return
    default: fatalError("Unexpected receiver request")
    }
    client!.urlProtocol(self, didReceive: HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, cacheStoragePolicy: .notAllowed)
    client!.urlProtocol(self, didLoad: try! JSONSerialization.data(withJSONObject: reply))
    client!.urlProtocolDidFinishLoading(self)
  }
}

@main struct WidgetTest {
  static func main() async {
    let options = URLSessionConfiguration.ephemeral
    options.protocolClasses = [Fixture.self]
    let control = ReceiverControl(options: options)
    let buttons = ["toggle": "receiver-a", "next": "receiver-b"]
    var config: [String: Any] = ["buttons": buttons, "host": "192.168.1.50", "input": "deezer"]
    func publish() {
      WidgetsStorage.config = String(decoding: try! JSONSerialization.data(withJSONObject: config), as: UTF8.self)
      WidgetsStorage.timeline = [["props": ["buttons": buttons, "playing": true] as [String: Any]]]
    }
    func card() -> [String: Any] { WidgetsStorage.timeline[0]["props"] as! [String: Any] }
    publish()
    await control.handle("receiver-other")
    Fixture.input = "usb"
    await control.handle("receiver-a")
    precondition(Fixture.writes.isEmpty)
    Fixture.input = "deezer"
    await control.handle("receiver-a")
    precondition(card()["playing"] as? Bool == false)
    await control.handle("receiver-a")
    precondition(card()["playing"] as? Bool == true)
    Fixture.input = "cd"
    config["input"] = "cd"
    config["cd"] = ["seconds": 200, "count": 2]
    config["songs"] = [["title": "First"], ["title": "Second"]]
    publish()
    await control.handle("receiver-b")
    precondition(card()["title"] as? String == "Second")
    WidgetsStorage.config = ""
    await control.handle("receiver-b")
    precondition(Fixture.writes == ["netusb/setPlayback?playback=pause", "netusb/setPlayback?playback=play", "cd/setPlayback?playback=next"])
    print("passed")
  }
}
