package expo.modules.widgets

import android.content.Context
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

internal object ReceiverControl {
  private val busy = AtomicBoolean()
  private val http = OkHttpClient.Builder().retryOnConnectionFailure(false)
    .followRedirects(false).callTimeout(1800, TimeUnit.MILLISECONDS).build()

  fun handle(context: Context, target: String) {
    if (!busy.compareAndSet(false, true)) return
    try {
      control(context, target)
    } catch (_: Exception) {
      // Keep the last confirmed state on timeout or malformed receiver data.
    } finally { busy.set(false) }
  }

  private fun control(context: Context, target: String) {
    fun configuration() = WidgetsStorage.getString(context, "mosaicast.receiver")
    val raw = configuration() ?: return
    val config = JSONObject(raw)
    val buttons = config.getJSONObject("buttons")
    val key = listOf("toggle", "previous", "next").firstOrNull { buttons.optString(it) == target } ?: return
    val host = config.getString("host")
    val input = config.getString("input")
    val cd = config.optJSONObject("cd")
    val route = if (cd == null) "netusb" else "cd"
    fun request(path: String): JSONObject {
      val request = Request.Builder().url("http://$host/YamahaExtendedControl/v1/$path").build()
      return http.newCall(request).execute().use {
        check(it.code == 200)
        val body = checkNotNull(it.body)
        check(!body.source().request(262145L))
        JSONObject(body.string()).also { json -> check(json.getInt("response_code") == 0) }
      }
    }
    fun info() = request("$route/getPlayInfo").also {
      if (cd == null) check(it.getString("input") == input)
      else check(it.getString("device_status") == "ready" && it.getInt("disc_time") == cd.getInt("seconds")
        && it.getInt("total_tracks") == cd.getInt("count"))
    }
    val status = request("main/getStatus")
    if (status.getString("power") != "on" || status.getString("input") != input) return
    val playback = info().getString("playback")
    if (playback !in listOf("play", "pause", "stop") || raw != configuration()) return
    val action = if (key != "toggle") key else if (playback == "play") "pause" else "play"
    runCatching { request("$route/setPlayback?playback=$action") }
    Thread.sleep(if (key == "toggle") 300L else 850L)
    val after = info()
    val name = "MosaicastPlayer"
    val card = WidgetsLayoutRegistry.props(context, name)?.toMutableMap() ?: return
    if (raw != configuration() || (card["buttons"] as? Map<*, *>)?.get(key) != target) return
    val playing = after.getString("playback") == "play"
    card["playing"] = playing
    val labels = JSONObject(card["labels"] as Map<*, *>)
    labels.put("toggle", config.getString(if (playing) "pause" else "play"))
    card["labels"] = WidgetsJson.parseMap(labels.toString())
    val number = after.optInt("track_number")
    val song = config.optJSONArray("songs")?.optJSONObject(number - 1)
    val title = (song?.optString("title") ?: after.optString("track")).take(120)
    if (song != null) {
      card["artist"] = listOf(song.optString("artist"), config.optString("album")).filter { it.isNotBlank() }.joinToString(" · ").take(120)
    } else {
      val artist = listOf("artist", "album").map { after.optString(it) }.filter { it.isNotBlank() }.joinToString(" · ").take(120)
      if (cd == null && (artist != card["artist"] || title != card["title"])) card.remove("cover")
      card["artist"] = artist
    }
    card["title"] = title.ifBlank { if (cd == null) "Mosaicast" else "CD · $number / ${cd.getInt("count")}" }
    WidgetsStorage.set(context, "__expo_widgets_${name}_props", card)
    WidgetsUpdater.reload(context, name)
  }
}
