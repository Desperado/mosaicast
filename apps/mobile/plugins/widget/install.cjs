// Expo 58 delivers interactions to a running JS listener. Intercept our opaque
// receiver targets inside the existing intent/receiver, even on a cold start.
const fs = require('node:fs');
const path = require('node:path');
const root = path.dirname(require.resolve('expo-widgets/package.json'));
const android = 'android/src/main/java/expo/modules/widgets/';
function patch(file, anchor, replacement) {
  const name = path.join(root, file);
  const source = fs.readFileSync(name, 'utf8');
  if (source.includes(replacement)) return;
  if (source.split(anchor).length !== 2) throw Error('Review expo-widgets integration in ' + file);
  fs.writeFileSync(name, source.replace(anchor, () => replacement));
}
for (const [file, dir] of [['ReceiverControl.swift', 'ios/'], ['ReceiverControl.kt', android]]) {
  fs.copyFileSync(path.join(__dirname, file), path.join(root, dir, file));
}
const name = 'Name("ExpoWidgets")';
patch('ios/WidgetsModule.swift', name, name + `
    Function("setMosaicastTarget") { (value: String) in
      WidgetsStorage.set(value, forKey: "mosaicast.receiver")
    }`);
const intent = 'ios/Widgets/AppIntent.swift';
// Run home-screen actions in the app process too, without foregrounding it.
patch(intent, 'struct WidgetUserInteraction: AppIntent', 'struct WidgetUserInteraction: LiveActivityIntent');
for (const type of ['WidgetUserInteraction', 'LiveActivityUserInteraction']) {
  const source = fs.readFileSync(path.join(root, intent), 'utf8');
  const start = source.indexOf('struct ' + type + ':');
  const end = source.indexOf('some IntentResult {', start);
  if (start < 0 || end < 0) throw Error('Review expo-widgets intents');
  const anchor = source.slice(start, end + 'some IntentResult {'.length);
  patch(intent, anchor, anchor + `
    if let target, target.hasPrefix("receiver-") {
      await ReceiverControl.shared.handle(target)
      return .result()
    }`);
}
patch(android + 'WidgetsModule.kt', name, name + `
    Function("setMosaicastTarget") { value: String ->
      appContext.reactContext?.let { WidgetsStorage.set(it, "mosaicast.receiver", value) }
      Unit
    }`);
const handle = 'WidgetsInteraction.handle(context.applicationContext, source, target)';
patch(android + 'ExpoWidgetsAppWidgetProvider.kt', handle, `if (source == "MosaicastPlayer" && target.startsWith("receiver-")) {
        val pending = goAsync()
        kotlin.concurrent.thread {
          try { ReceiverControl.handle(context.applicationContext, target) }
          finally { pending.finish() }
        }
        return
      }
      ` + handle);
