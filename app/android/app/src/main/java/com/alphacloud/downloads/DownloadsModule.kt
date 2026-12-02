package com.alphacloud.downloads

import android.app.DownloadManager
import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.PersistableBundle
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.io.File

/**
 * File helpers for the app. enqueue: hands a download to Android's Download Manager. Android shows the progress
 * notification, keeps going if the app is closed, retries on network changes,
 * and saves the file to Downloads/Alpha Cloud.
 */
class DownloadsModule(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {

  override fun getName() = "AlphaFiles"

  @ReactMethod
  fun enqueue(url: String, fileName: String, mimeType: String, promise: Promise) {
    try {
      val safeName = fileName.replace(Regex("[\\\\/:*?\"<>|]"), "_").ifBlank { "download" }
      val request = DownloadManager.Request(Uri.parse(url))
        .setTitle(safeName)
        .setDescription("Alpha Cloud")
        .setMimeType(mimeType)
        .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
        .setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, "Alpha Cloud/$safeName")
        .setAllowedOverMetered(true)
        .setAllowedOverRoaming(true)
      val manager = reactApplicationContext.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
      promise.resolve(manager.enqueue(request).toDouble())
    } catch (e: Exception) {
      promise.reject("DOWNLOAD_FAILED", e.message, e)
    }
  }

  /**
   * Deletes a temporary copy made for an upload (picked documents, camera and
   * gallery copies). Only files inside this app's cache folder can be removed;
   * anything else is refused, so a wrong path can never delete user files.
   */
  @ReactMethod
  fun deleteCachedFile(uri: String, promise: Promise) {
    try {
      val path = Uri.parse(uri).path
      if (path == null) {
        promise.resolve(false)
        return
      }
      val file = File(path).canonicalFile
      val cacheDir = reactApplicationContext.cacheDir.canonicalFile
      if (!file.path.startsWith(cacheDir.path + File.separator) || !file.isFile) {
        promise.resolve(false)
        return
      }
      promise.resolve(file.delete())
    } catch (e: Exception) {
      promise.resolve(false)
    }
  }

  /**
   * Copies text to the clipboard. sensitive (share-link PINs): Android 13+
   * hides it from the clipboard preview and keyboard suggestions.
   */
  @ReactMethod
  fun copyText(text: String, sensitive: Boolean, promise: Promise) {
    try {
      val clip = ClipData.newPlainText("Alpha Cloud", text)
      if (sensitive && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        clip.description.extras = PersistableBundle().apply {
          putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true)
        }
      }
      val manager = reactApplicationContext.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
      manager.setPrimaryClip(clip)
      promise.resolve(true)
    } catch (e: Exception) {
      promise.reject("COPY_FAILED", e.message, e)
    }
  }
}
