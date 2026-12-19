plugins {
    id("com.android.application")
}

// WFF v4 resource-only watch face (technical-spec 5.2). No code, separate package from :wear.
android {
    namespace = "dev.agentwatch.face"
    compileSdk = 36
    defaultConfig {
        applicationId = "dev.agentwatch.face"
        minSdk = 36
        targetSdk = 36
        versionCode = 1
        versionName = "0.1-p0"
    }
    buildTypes {
        // Keep resource names: WFF looks drawables up by name.
        getByName("release") { isMinifyEnabled = false; isShrinkResources = false }
    }
}
