plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}
android {
    namespace = "space.mcpnotifier"
    compileSdk = 36
    defaultConfig {
        applicationId = "space.mcpnotifier"
        manifestPlaceholders["appLabel"] = "MCP Notifier"
        minSdk = 26
        targetSdk = 36
        versionCode = 10000
        versionName = "1.0.0"
    }
    buildTypes.getByName("debug") {
        applicationIdSuffix = ".preview"
        versionNameSuffix = "-test"
        manifestPlaceholders["appLabel"] = "MCP Notifier Test"
    }
    val signingPath = providers.environmentVariable("ANDROID_KEYSTORE_PATH").orNull
    if (signingPath != null) {
        signingConfigs {
            create("production") {
                storeFile = file(signingPath)
                storePassword = providers.environmentVariable("ANDROID_KEYSTORE_PASSWORD").get()
                keyAlias = providers.environmentVariable("ANDROID_KEY_ALIAS").get()
                keyPassword = providers.environmentVariable("ANDROID_KEY_PASSWORD").get()
            }
        }
        buildTypes.getByName("release").signingConfig = signingConfigs.getByName("production")
    }
    buildFeatures { compose = true }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    kotlinOptions { jvmTarget = "17" }
    lint { abortOnError = true }
}
dependencies {
    implementation(platform("androidx.compose:compose-bom:2025.05.01"))
    implementation("androidx.activity:activity-compose:1.10.1")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.9.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2")
    testImplementation("junit:junit:4.13.2")
}

// The common delivery contract is a test-only resource; never package it in the APK.
tasks.withType<org.gradle.api.tasks.testing.Test>().configureEach {
    systemProperty("notifier.protocol.fixture", rootProject.file("../protocol/fixtures/v1-delivery.tsv").absolutePath)
}
