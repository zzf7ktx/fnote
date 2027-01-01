import fs from "node:fs";
import path from "node:path";

const androidMain = path.resolve("src-tauri/gen/android/app/src/main");
const manifestPath = path.join(androidMain, "AndroidManifest.xml");
const javaRoot = path.join(androidMain, "java");
const xmlDir = path.join(androidMain, "res", "xml");
const pathsXmlPath = path.join(xmlDir, "fnote_update_paths.xml");

function findFileRecursive(dir, targetName) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const hit = findFileRecursive(full, targetName);
      if (hit) return hit;
    } else if (entry.name === targetName) {
      return full;
    }
  }
  return null;
}

if (!fs.existsSync(manifestPath)) {
  throw new Error(`AndroidManifest.xml not found at ${manifestPath}`);
}

// 1. Patch AndroidManifest.xml with audio + install-packages permissions & dedicated FileProvider
let manifest = fs.readFileSync(manifestPath, "utf8");
const permissions = [
  "android.permission.RECORD_AUDIO",
  "android.permission.MODIFY_AUDIO_SETTINGS",
  "android.permission.REQUEST_INSTALL_PACKAGES",
];
const missingPerms = permissions
  .filter((perm) => !manifest.includes(perm))
  .map((perm) => `    <uses-permission android:name="${perm}" />`);

if (missingPerms.length > 0) {
  manifest = manifest.replace(
    /<application\b/,
    `${missingPerms.join("\n")}\n    <application`
  );
}

if (!manifest.includes("FNoteUpdateFileProvider")) {
  const providerBlock = `        <provider
            android:name=".FNoteUpdateFileProvider"
            android:authorities="\${applicationId}.fnote.updateprovider"
            android:exported="false"
            android:grantUriPermissions="true">
            <meta-data
                android:name="android.support.FILE_PROVIDER_PATHS"
                android:resource="@xml/fnote_update_paths" />
        </provider>\n    </application>`;
  manifest = manifest.replace("</application>", providerBlock);
}

fs.writeFileSync(manifestPath, manifest, "utf8");

// 2. Write res/xml/fnote_update_paths.xml
fs.mkdirSync(xmlDir, { recursive: true });
fs.writeFileSync(
  pathsXmlPath,
  `<?xml version="1.0" encoding="utf-8"?>
<paths xmlns:android="http://schemas.android.com/apk/res/android">
    <cache-path name="updates" path="updates/" />
</paths>
`,
  "utf8"
);

// 3. Locate MainActivity.kt and preserve its package line
const mainKtPath = findFileRecursive(javaRoot, "MainActivity.kt");
if (!mainKtPath) {
  throw new Error(`MainActivity.kt not found under ${javaRoot}`);
}
const pkgDir = path.dirname(mainKtPath);
const existingMain = fs.readFileSync(mainKtPath, "utf8");
const pkgLine = existingMain.split(/\r?\n/)[0].trim();
if (!pkgLine.startsWith("package ")) {
  throw new Error(`Unexpected first line in MainActivity.kt: ${pkgLine}`);
}

// 4. Write dedicated FileProvider subclass (avoids manifest collisions with Tauri's FileProvider)
fs.writeFileSync(
  path.join(pkgDir, "FNoteUpdateFileProvider.kt"),
  `${pkgLine}

import androidx.core.content.FileProvider

class FNoteUpdateFileProvider : FileProvider()
`,
  "utf8"
);

// 5. Write native Android APK auto-updater WebView JS bridge
fs.writeFileSync(
  path.join(pkgDir, "FNoteAndroidUpdater.kt"),
  `${pkgLine}

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.atomic.AtomicBoolean

class FNoteAndroidUpdater(
    private val activity: MainActivity,
    private val webView: WebView
) {
    private val cancelled = AtomicBoolean(false)

    companion object {
        private const val ALLOWED_PREFIX =
            "https://github.com/zzf7ktx/fnote/releases/download/"
        private const val MAX_REDIRECTS = 6
    }

    private fun emitJson(payload: JSONObject) {
        val serialized = payload.toString()
        webView.post {
            webView.evaluateJavascript(
                "window.__fnoteAndroidUpdateEvent && window.__fnoteAndroidUpdateEvent($serialized);",
                null
            )
        }
    }

    internal fun emitProgress(pct: Int, downloadedBytes: Long, totalBytes: Long, stage: String) {
        val obj = JSONObject()
            .put("type", "progress")
            .put("pct", pct)
            .put("downloadedBytes", downloadedBytes)
            .put("totalBytes", totalBytes)
            .put("stage", stage)
        emitJson(obj)
    }

    internal fun emitError(message: String) {
        val obj = JSONObject()
            .put("type", "error")
            .put("message", message)
        emitJson(obj)
    }

    private fun emitDone() {
        val obj = JSONObject().put("type", "done")
        emitJson(obj)
    }

    @JavascriptInterface
    fun isAvailable(): Boolean = true

    @JavascriptInterface
    fun canInstallPackages(): Boolean {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.O ||
            activity.packageManager.canRequestPackageInstalls()
    }

    @JavascriptInterface
    fun cancelUpdate() {
        cancelled.set(true)
    }

    @JavascriptInterface
    fun startUpdate(url: String, fileName: String, expectedSha256: String) {
        if (!url.startsWith(ALLOWED_PREFIX)) {
            emitError("Invalid update URL (must be an official FNote GitHub release).")
            return
        }
        val lowerName = fileName.lowercase()
        if (fileName.isEmpty() ||
            fileName.contains('/') ||
            fileName.contains('\\\\') ||
            fileName.contains("..") ||
            !lowerName.endsWith(".apk")
        ) {
            emitError("Invalid APK file name.")
            return
        }

        cancelled.set(false)

        Thread {
            var partFile: File? = null
            var conn: HttpURLConnection? = null
            try {
                emitProgress(0, 0L, 0L, "Connecting to GitHub Releases...")

                var currentUrl = url
                var redirects = 0
                while (true) {
                    val opened = URL(currentUrl).openConnection() as HttpURLConnection
                    opened.instanceFollowRedirects = false
                    opened.connectTimeout = 20_000
                    opened.readTimeout = 30_000
                    opened.setRequestProperty("User-Agent", "FNote-Updater")
                    opened.connect()

                    val code = opened.responseCode
                    if (code in listOf(301, 302, 303, 307, 308)) {
                        val location = opened.getHeaderField("Location")
                        opened.disconnect()
                        if (location.isNullOrBlank() || redirects >= MAX_REDIRECTS) {
                            emitError("Too many redirects while downloading update.")
                            return@Thread
                        }
                        currentUrl = URL(URL(currentUrl), location).toString()
                        redirects++
                        continue
                    }

                    if (code != HttpURLConnection.HTTP_OK) {
                        opened.disconnect()
                        emitError("GitHub returned HTTP $code for APK download.")
                        return@Thread
                    }

                    conn = opened
                    break
                }

                val activeConn = conn ?: return@Thread
                val totalBytes = activeConn.getHeaderField("Content-Length")?.toLongOrNull()
                    ?: activeConn.contentLength.toLong().coerceAtLeast(0L)

                val updatesDir = File(activity.cacheDir, "updates")
                if (!updatesDir.exists()) updatesDir.mkdirs()

                val destFile = File(updatesDir, fileName)
                val tempPart = File(updatesDir, "$fileName.part")
                partFile = tempPart

                val digest = MessageDigest.getInstance("SHA-256")
                var downloaded = 0L
                var lastPct = -1
                var lastEmitMs = 0L
                val buf = ByteArray(8192)

                activeConn.inputStream.use { input ->
                    FileOutputStream(tempPart).use { output ->
                        while (true) {
                            if (cancelled.get()) {
                                tempPart.delete()
                                emitError("Update cancelled")
                                return@Thread
                            }
                            val n = input.read(buf)
                            if (n <= 0) break
                            output.write(buf, 0, n)
                            digest.update(buf, 0, n)
                            downloaded += n.toLong()

                            val pct = if (totalBytes > 0L) {
                                ((downloaded * 96L) / totalBytes).toInt().coerceIn(0, 96)
                            } else {
                                0
                            }
                            val now = System.currentTimeMillis()
                            if (pct != lastPct || (now - lastEmitMs) >= 100L) {
                                emitProgress(pct, downloaded, totalBytes, "Downloading APK update...")
                                lastPct = pct
                                lastEmitMs = now
                            }
                        }
                        output.flush()
                    }
                }
                activeConn.disconnect()
                conn = null

                emitProgress(97, downloaded, totalBytes, "Verifying download integrity (SHA-256)...")
                val actualHex = digest.digest().joinToString("") { "%02x".format(it) }
                val rawExpected = expectedSha256.trim()
                val cleanExpected = when {
                    rawExpected.startsWith("sha256:", ignoreCase = true) ->
                        rawExpected.substring(7).trim().lowercase()
                    else -> rawExpected.lowercase()
                }
                if (cleanExpected.isNotEmpty() && cleanExpected != actualHex) {
                    tempPart.delete()
                    emitError("SHA-256 checksum mismatch — download may be corrupted.")
                    return@Thread
                }

                if (destFile.exists()) destFile.delete()
                if (!tempPart.renameTo(destFile)) {
                    tempPart.copyTo(destFile, overwrite = true)
                    tempPart.delete()
                }
                partFile = null

                activity.runOnUiThread {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
                        !activity.packageManager.canRequestPackageInstalls()
                    ) {
                        activity.pendingInstallApk = destFile
                        emitProgress(
                            99,
                            downloaded,
                            totalBytes.coerceAtLeast(downloaded),
                            "Allow 'Install unknown apps' for FNote, then return to continue..."
                        )
                        try {
                            val settingsIntent = Intent(
                                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                                Uri.parse("package:\${activity.packageName}")
                            )
                            activity.startActivity(settingsIntent)
                        } catch (e: Exception) {
                            activity.pendingInstallApk = null
                            emitError("Could not open Android install permission settings: \${e.message}")
                        }
                    } else {
                        launchApkInstaller(destFile, "Opening Android installer...")
                    }
                }
            } catch (e: Exception) {
                partFile?.delete()
                emitError(e.message ?: "Failed to download APK update.")
            } finally {
                conn?.disconnect()
            }
        }.start()
    }

    internal fun launchApkInstaller(apkFile: File, stageText: String) {
        try {
            val size = apkFile.length()
            emitProgress(100, size, size, stageText)
            val uri = FileProvider.getUriForFile(
                activity,
                "\${activity.packageName}.fnote.updateprovider",
                apkFile
            )
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            activity.startActivity(intent)
            emitDone()
        } catch (e: Exception) {
            emitError("Could not launch Android installer: \${e.message}")
        }
    }
}
`,
  "utf8"
);

// 6. Write MainActivity.kt keeping dark edge-to-edge bar styling + registering JS updater bridge + onResume continuation
fs.writeFileSync(
  mainKtPath,
  `${pkgLine}

import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.view.View
import android.webkit.WebView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import java.io.File

class MainActivity : TauriActivity() {
    private var updaterBridge: FNoteAndroidUpdater? = null

    @Volatile
    internal var pendingInstallApk: File? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        window.statusBarColor = Color.parseColor("#1c1714")
        window.navigationBarColor = Color.parseColor("#17120f")
        val controller = WindowCompat.getInsetsController(window, window.decorView)
        controller.isAppearanceLightStatusBars = false
        controller.isAppearanceLightNavigationBars = false

        val content = findViewById<View>(android.R.id.content)
        content.setBackgroundColor(Color.parseColor("#1c1714"))
        ViewCompat.setOnApplyWindowInsetsListener(content) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }
    }

    override fun onWebViewCreate(webView: WebView) {
        super.onWebViewCreate(webView)
        val bridge = FNoteAndroidUpdater(this, webView)
        updaterBridge = bridge
        webView.addJavascriptInterface(bridge, "__FNOTE_ANDROID_UPDATER__")
    }

    override fun onResume() {
        super.onResume()
        val pending = pendingInstallApk
        if (pending != null) {
            pendingInstallApk = null
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O ||
                packageManager.canRequestPackageInstalls()
            ) {
                updaterBridge?.launchApkInstaller(
                    pending,
                    "Permission granted! Opening Android installer..."
                )
            } else {
                updaterBridge?.emitError(
                    "Install permission was not granted. Enable 'Allow from this source' for FNote and try again."
                )
            }
        }
    }
}
`,
  "utf8"
);

console.log(`Patched Android project cleanly under ${pkgDir}`);
