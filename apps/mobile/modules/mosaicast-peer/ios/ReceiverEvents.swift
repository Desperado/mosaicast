import Darwin
import Foundation

// Receive unicast notifications only on the current Wi-Fi interface. Packets
// invalidate a snapshot; never apply network-supplied values to the controls.
final class ReceiverEvents {
  private let queue = DispatchQueue(label: "Mosaicast.receiver.events")
  private var source: DispatchSourceRead?

  func stop() {
    queue.sync { source?.cancel(); source = nil }
  }

  func start(host: String, local: String, changed: @escaping (Int) -> Void) -> Int {
    queue.sync {
      source?.cancel()
      source = nil
      guard LocalAddress.privateIPv4(host), LocalAddress.privateIPv4(local) else { return 0 }
      let fd = socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP)
      guard fd >= 0 else { return 0 }
      var address = sockaddr_in()
      address.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
      address.sin_family = sa_family_t(AF_INET)
      address.sin_addr.s_addr = inet_addr(local)
      var size = socklen_t(address.sin_len)
      let bound = withUnsafeMutablePointer(to: &address) {
        $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
          bind(fd, $0, size) == 0 && getsockname(fd, $0, &size) == 0
        }
      }
      guard bound, fcntl(fd, F_SETFL, O_NONBLOCK) == 0 else { close(fd); return 0 }
      let port = Int(UInt16(bigEndian: address.sin_port))
      let sender = inet_addr(host)
      let listener = DispatchSource.makeReadSource(fileDescriptor: fd, queue: queue)
      listener.setCancelHandler { close(fd) }
      var last = 0.0
      listener.setEventHandler {
        var bytes = [UInt8](repeating: 0, count: 8193)
        var remote = sockaddr_in()
        var length = socklen_t(MemoryLayout<sockaddr_in>.size)
        let count = withUnsafeMutablePointer(to: &remote) {
          $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
            recvfrom(fd, &bytes, 8193, 0, $0, &length)
          }
        }
        let now = ProcessInfo.processInfo.systemUptime
        guard remote.sin_addr.s_addr == sender, (1...8192).contains(count),
              now - last >= 0.15, Self.invalidates(Data(bytes.prefix(count))) else { return }
        last = now
        changed(port)
      }
      source = listener
      listener.resume()
      return port
    }
  }

  static func invalidates(_ data: Data) -> Bool {
    guard let event = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return false }
    for key in ["main", "netusb", "cd", "tuner", "system"] {
      guard let fields = event[key] as? [String: Any] else { continue }
      // Playback time ticks every second. The UI advances between real reads.
      if fields.keys.contains(where: { $0 != "play_time" }) { return true }
    }
    return false
  }
}
