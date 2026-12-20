# Mosaicast · MosAIcast

Choose music on your phone or Samsung Frame and let your Yamaha MusicCast
receiver play it. Mosaicast is an independent, open-source controller for iOS,
Android and Samsung Tizen. An iPhone and TV can share one receiver over the home
network without leaving a computer running.

Try the [demo in English or Ukrainian](docs/screenshots/README.md), read the
[iPhone beta notes](docs/testflight.md), or [set up the TV](apps/frame/README.md).

## Listening

Find a Yamaha on the phone's local network, or connect by private IPv4 to read its main-zone status,
capabilities and track metadata, and control power, volume, mute, input and
network/USB playback. Available controls and volume limits come from the device.
Source browsing offers folders, paging, menu-provided search and playback for
reported Deezer, PC/NAS, USB and internet-radio inputs. Menu availability and
actions are read from Yamaha; service login stays in Yamaha's app.
Choose a saved Yamaha in **Rooms** to switch receivers. The app reconnects to
the last successful selection on launch and only reads state.
English/Ukrainian and system/light/dark appearance are supported.

Demo mode uses two fictional rooms and never contacts hardware. Switching to
it disconnects the app session without changing Yamaha playback. Old saved demo
addresses are not automatically promoted into live connections.

The laptop web preview has been connected to a CD-NT670D to verify status,
metadata, sources and restoration. A tester has confirmed native iPhone connection
and local discovery with a CD-NT670D. Android and denied-permission flows remain
unverified; this is not a model-wide compatibility claim.

## Repository layout

```text
apps/mobile/          Expo Router app for iOS, Android, and web preview
apps/frame/           Samsung Frame / Tizen TV app
packages/musiccast/   Framework-independent local Yamaha adapter and demo
packages/i18n/        Typed English/Ukrainian copy
packages/design/      Theme, spacing, and radius tokens
docs/design/         Design prompts, user feedback, and prototype intake
```

## Listening on the TV

Open **Connect phone + TV** on both screens and scan the TV code on your iPhone.
[Pairing instructions](docs/companion.md) also cover manual setup and recovery.
While both apps are open, the iPhone coordinates playback. If the phone closes,
the TV can take over after a recovery interval and **Refresh**. Each screen keeps
its own navigation and appearance. Standalone and demo modes remain available.

In **Now playing**, choose the artist or album to look it up in the receiver’s
Deezer menu. **Current playlist** shows the receiver’s queue when the active
source and firmware provide it. While the phone coordinates, this requires a
phone build that supports playlist reads. The feature never edits the queue.

See the [integration notes](docs/samsung-frame-handoff.md) and
[Frame Music provenance](docs/frame-provenance.md). The latest changes still
need testing together on a physical iPhone, Samsung TV and receiver.

## Start

Use Node 24 LTS (`nvm use`) and npm 10 or newer. No account or API key is needed.

```bash
npm ci
npm run dev
npm run ios       # build/run locally; requires full Xcode and an iOS simulator
npm run android   # build/run locally; requires Android Studio/SDK and a device
npm run web       # browser preview; live connection also needs the bridge below
```

Dependencies are pinned by the root `package-lock.json`. Run installs from the
root. Expo SDK 58 is intentional; avoid mixing SDK versions in this workspace.
For native Expo dependencies, use `npx expo install <package>` in `apps/mobile`.
Router and Metro follow [Expo's monorepo setup](https://docs.expo.dev/guides/monorepos/).

```bash
npm run check          # lint, all workspace typechecks, adapter/i18n/preferences tests
npm run bundle:check   # Expo iOS, Android, and web production bundles
npx playwright install chromium
npm run test:layout    # phone viewport checks against the exported web bundle
```

CI also builds the classic TV bundle and runs all three checks on pull requests and pushes to main. The export checks
iOS, Android, and web bundles; it does not compile or install native binaries.
See [native builds](docs/native-builds.md) to produce an Android APK or iOS preview.
Local and preview builds install as **Mosaicast Dev**, alongside the official
TestFlight/store app. The `production` EAS profile keeps the official app identity.

See [mobile layout validation](docs/mobile-layout.md) for the viewport matrix
and the remaining checks that require a physical phone.

The dependency audit currently reports upstream advisories. See
[dependency status](docs/dependency-status.md) for the findings and release follow-up.

## Connect from the laptop

Yamaha's API does not provide browser CORS headers. Keep both commands running
in separate terminals from this repository root:

```bash
npm run bridge
npm run web --workspace @mosaicast/mobile -- --port 8091
```

Open `http://localhost:8091`, choose **Find your Yamaha**, and enter your Yamaha's
private IPv4 address. The device and laptop must share a reachable local network.
If the bridge stops, the app shows an actionable error and disables stale controls.
The bridge listens only on `127.0.0.1:8092`, accepts fixed localhost origins on
ports 8081, 8091 and 19006, and restricts targets to private IPv4 addresses.
It is a local development tool; never deploy or expose it on your LAN or internet.

Native builds use the Yamaha API directly and do not need the bridge. Native
local-network/HTTP settings are included in Expo configuration; they require a
new native build, and are not applied to an existing Expo Go binary. Before
claiming mobile compatibility, test local-network access and denied permissions
on actual iOS/Android builds. Remote power-on needs Network Standby enabled on
the Yamaha. Selecting an input does not sign into a music service. With a
browsable input selected and the device on, tap **Browse** next to the source
selector. **Back one level** navigates folders; **Back** returns to
Listen. Play buttons request playback; opening folders does not start it.
If another remote changes the menu, refresh it before selecting an item.
See [source browsing](docs/source-browsing.md) for scope and validation limits.

Swipe the cover left for the next track or right for the previous one.
Double-tap the artwork or use the expand button for an immersive player.
Double-tap again or use Close to leave. The screen stays awake in this view.
In demo rooms and on a directly connected Yamaha playing from Server (PC / NAS),
tap or drag the timeline in either player and release to seek. Other inputs
and companion mode show progress only (Yamaha Extended Control §7.4).

Native builds include a medium home screen widget with the last observed track.
Open Mosaicast first, then add the widget through the system picker.
With demo or direct playback active, the widget shows available cover art
and previous, play/pause and next controls. Tap the cover or text to open Listen.
Direct mode buttons run in the background. Each tap checks power, input and
playback before sending a single command. Demo buttons need a running demo.
Interactive buttons require iOS 17 or newer on iPhone. Companion mode is display only.

On receivers advertising CD playback, open CD tracks to select a track.
The inner transport buttons scan briefly in either direction during playback.
Yamaha does not offer exact CD positioning. For discs without CD-Text, search
by artist and album in CD tracks. Only the typed query and selected album ID
go to Deezer. The app downloads artwork from Deezer’s image CDN. It remembers
the selected edition locally by track count and total duration. Use Unlink
album if a different disc shares those values.

Player widget is on by default. Switch it off in Settings to clear the Home
Screen card and end the iPhone Live Activity. On iPhone, playing or paused
tracks start a Live Activity automatically when the app is active. The Lock
Screen and expanded Dynamic Island offer the same controls. Tap the card to
open Listen for seeking. Backgrounding the app pauses
receiver checks. The activity marks its state stale after 30 seconds or at
the predicted end of the track, whichever comes first.

Writes are sent once. If a result is uncertain, explicitly refresh status before
another command. In direct mode on iOS, notifications from the selected Yamaha
trigger a fresh read of power, input, volume and playback. All direct clients
also refresh after five seconds of inactivity. Track progress advances locally
between reads. Updates pause in the background, hidden browser tabs and demo rooms.
After a failed read, a banner offers an immediate refresh. Automatic retries
start after five seconds and double the delay up to two minutes. Idle headphone list updates
keep their 30-second interval. Only a requested Bluetooth search polls every three seconds,
for at most 30 seconds, before returning to the normal interval.
Shared phone + TV mode retains its coordinator's two-second receiver updates;
these reads never start a Bluetooth search or replay a command.
Next/previous acknowledgement means accepted, not a confirmed track transition.
On iPhone, foreground physical volume buttons control the connected Yamaha.
The app restores the phone's original output volume when capture ends. This
integration still needs physical-device verification in the new preview.

Drag the volume slider to preview a level and release to send one command.
Use the minus and plus buttons for individual steps. A tap on the track leaves
the volume unchanged.

For radio, select the tuner source. FM seek stops at the next available station.
In demo mode, choose **Sources → FM / DAB → Stations** to simulate strong,
weak or absent reception. Star a station to keep it at the top of its band
across both demo rooms and restarts. Choose **DAB → Rescan** to watch the
station count rise or cancel the scan. All stations and track names are fictional.

On receivers advertising DAB scanning, choose **DAB → Rescan** to search again.
Use **Cancel scan** while scanning. The receiver can report progress and a
station count. **Presets** lists saved entries by FM frequency or DAB station
ID. Use the previous and next controls to explore unsaved DAB services.

On Yamaha devices that advertise Bluetooth transmission, **Listen → Bluetooth
headphones** lets you enable output, search, connect and disconnect. Select a
source other than Bluetooth, enable output, put the headphones in pairing mode,
then search and select them. Audio goes directly from Yamaha to the headphones.
The list comes from Yamaha's last search; ordinary refresh never starts a search.
Search acknowledgement is distinct from a confirmed connection. These controls
have automated coverage; a user has confirmed a headphone connection on hardware.
Headphone volume must be adjusted on the headphones; the Yamaha volume/mute
controls affect its speakers. **Remove from this app** hides disconnected old
headphones locally for the selected Yamaha, including after restarting the app.
**Restore removed headphones** shows them again. Yamaha's documented API does
not expose pairing deletion, so removal does not erase its pairing records.

## Implementation order

1. Validate the implemented onboarding, Listen, Rooms, Connection, and Settings
   screens on iOS and Android, including safe areas, keyboards, and accessibility.
2. Validate the native connection and permission flows, hardware commands,
   offline/resume behavior and concurrent external remote changes.
3. Validate source browsing on hardware, then add Library, artwork, broader discovery, and multiroom functions.
4. Validate the optional companion on both physical devices. Future AI
   action plan must show its actions and require user approval before writes.
5. Later, prototype a Mosaicast app for Apple Watch (watchOS). Start with
   album art, track title, artist, and previous, play/pause, and next controls.
   Evaluate iPhone connectivity and show when the receiver is unavailable.

See [architecture](docs/architecture.md), [design intake](docs/design/design-intake.md),
and [release checklist](docs/releasing.md). Real-device testing is required
before claiming model support. Music services vary by model, firmware, region,
and account; listing an input does not prove its catalog can be browsed.

## Find a Yamaha on your phone

On the Connection screen, tap **Search local network**, allow local-network
access, then tap a result to connect. Search runs only when
requested and reads device information; it does not power on or change devices.
Cancel, leaving the screen, or moving the app to the background stops it.

This first search checks addresses `.1`–`.254` sharing the phone's first three
IPv4 numbers (a `/24` range), with at most 12 requests at
once and a 1.2-second timeout per address. It normally finishes within 30 seconds.
This is not subnet-mask detection or SSDP: larger subnets, separate VLANs, VPNs,
guest-network isolation and Yamaha devices without Network Standby can prevent
discovery. Enter the IP manually when needed. Manual entry accepts commas as
dots and trims outer whitespace; missing separators are never guessed.

Search is native iOS/Android only. The browser preview still uses manual IP and
the local bridge. Search results and successful manual connections are saved
on this phone by private IP address and model, up to 32 receivers. Use the
minus button in Connection to forget one without changing playback. If an
address changes, search again and remove the old entry. Each connection reads
the receiver's current capabilities.

## Open source

MIT licensed; see [LICENSE](LICENSE), [third-party notices](THIRD_PARTY_NOTICES.md),
[contributing](CONTRIBUTING.md), [code of conduct](CODE_OF_CONDUCT.md), and
[security policy](SECURITY.md). Yamaha/MusicCast and service trademarks remain
with their owners. This project is not affiliated with Yamaha.
