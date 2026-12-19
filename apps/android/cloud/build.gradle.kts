import groovy.json.JsonSlurper

plugins {
    id("com.android.library")
}

// PROTOTYPE.md: secret + base URL come from aw.local.json (repo root, git-ignored).
// Android emulators reach the host's RTDB emulator at 10.0.2.2.
val awLocal: Map<*, *> = rootProject.file("../../aw.local.json").let { f ->
    if (f.exists()) JsonSlurper().parse(f) as Map<*, *> else emptyMap<String, Any>()
}
val awSecret = (awLocal["secret"] as String?) ?: "dev-secret"
val awDb = ((awLocal["db"] as String?) ?: "http://127.0.0.1:9000")
    .replace("127.0.0.1", "10.0.2.2").replace("localhost", "10.0.2.2")
val awNs = (awLocal["ns"] as String?) ?: "demo-agentwatch"

// FCM: google-services.json (apps/android/, git-ignored; see google-services.json.example) becomes the
// string resources FirebaseInitProvider reads, so no Google Services Gradle plugin is needed.
// Missing file = no Firebase: the apps run push-less (verify pull + debug SSE only).
val gServices: Map<*, *>? = rootProject.file("google-services.json").let { f ->
    if (f.exists()) JsonSlurper().parse(f) as Map<*, *> else null
}
val gProject = gServices?.get("project_info") as Map<*, *>?
val gClient = (gServices?.get("client") as List<*>?)
    ?.map { it as Map<*, *> }
    ?.firstOrNull { ((it["client_info"] as Map<*, *>)["android_client_info"] as Map<*, *>)["package_name"] == "dev.agentwatch" }

android {
    namespace = "dev.agentwatch.cloud"
    compileSdk = 36
    defaultConfig {
        minSdk = 30
        buildConfigField("String", "AW_SECRET", "\"$awSecret\"")
        buildConfigField("String", "AW_DB", "\"$awDb\"")
        buildConfigField("String", "AW_NS", "\"$awNs\"")
        buildConfigField("boolean", "AW_FCM", "${gClient != null}")
        if (gProject != null && gClient != null) {
            resValue("string", "google_app_id", (gClient["client_info"] as Map<*, *>)["mobilesdk_app_id"] as String)
            resValue("string", "google_api_key", ((gClient["api_key"] as List<*>)[0] as Map<*, *>)["current_key"] as String)
            resValue("string", "gcm_defaultSenderId", gProject["project_number"] as String)
            resValue("string", "project_id", gProject["project_id"] as String)
        }
    }
    buildFeatures { buildConfig = true; resValues = true }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    api("com.squareup.okhttp3:okhttp:5.3.2")
    api("com.squareup.okhttp3:okhttp-sse:5.3.2")
    api("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2")
    api("com.google.firebase:firebase-messaging:26.0.3")
}
