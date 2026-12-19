plugins {
    id("com.android.application")
}

android {
    namespace = "com.quantonedge.app"
    compileSdk = 36

    defaultConfig {
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        applicationId = "com.quantonedge.app"
        minSdk = 28
        targetSdk = 36
        versionCode = 18
        versionName = "0.13.0"
        // LiteRT-LM ships arm64 only; every modern Android phone is arm64.
        ndk { abiFilters += "arm64-v8a" }
    }

    // Release signing comes from the environment (CI secrets or your shell) — never from the repo.
    val ksPath = System.getenv("KP_KEYSTORE")
    signingConfigs {
        if (ksPath != null) {
            create("release") {
                storeFile = file(ksPath)
                storePassword = System.getenv("KP_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("KP_KEY_ALIAS")
                keyPassword = System.getenv("KP_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            if (ksPath != null) signingConfig = signingConfigs.getByName("release")
        }
    }

    buildFeatures { buildConfig = true }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    // On-device LLM runtime (Gemma 4 E2B). Runs locally; the model file is downloaded once from Hugging Face.
    implementation("com.google.ai.edge.litertlm:litertlm-android:0.19.1")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.11.0")
    implementation("com.google.code.gson:gson:2.14.0")
    // On-device neural voice (Kokoro-82M through sherpa-onnx, Apache-2.0; ONNX Runtime, MIT). The voice files are
    // downloaded once from Hugging Face, only if you choose the natural voice.
    implementation("com.github.k2-fsa.sherpa-onnx:sherpa-onnx:v2.0.1")

    testImplementation("junit:junit:4.13.2")
    // on-device checks, run by hand with `adb shell am instrument` (never uninstalls the app or its data)
    androidTestImplementation("androidx.test:runner:1.6.2")
    androidTestImplementation("androidx.test.ext:junit:1.2.1")
}

// The live market test loads years of real NSE data into memory.
tasks.withType<Test>().configureEach { maxHeapSize = "3g" }
