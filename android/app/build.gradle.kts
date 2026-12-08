import java.util.Base64

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// O app usa os mesmos arquivos do site (index.html, app.js, mobile.js, style.css),
// copiados da raiz do repositório na hora do build.
val webDir = rootDir.parentFile
val copyWeb by tasks.registering(Copy::class) {
    from(webDir) {
        include("index.html", "app.js", "mobile.js", "style.css", "icon-192.png", "icon-512.png", "manifest.webmanifest")
    }
    into(layout.buildDirectory.dir("generated/webassets/www"))
}

val versionNameProp = (findProperty("appVersionName") as String?) ?: "2.2.0"
val versionCodeProp = (findProperty("appVersionCode") as String?)?.toInt() ?: 1

android {
    namespace = "com.lunarneko.multichat"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.lunarneko.multichat"
        minSdk = 24
        targetSdk = 35
        versionCode = versionCodeProp
        versionName = versionNameProp
    }

    signingConfigs {
        create("release") {
            // Chave própria (secrets do GitHub) se existir; senão usa a chave fixa do repositório,
            // assim as atualizações instalam por cima sem precisar desinstalar.
            val ksB64 = System.getenv("MULTICHAT_KEYSTORE_B64")
            if (!ksB64.isNullOrBlank()) {
                val f = layout.buildDirectory.file("release.jks").get().asFile
                f.parentFile.mkdirs()
                f.writeBytes(Base64.getMimeDecoder().decode(ksB64))
                storeFile = f
                storePassword = System.getenv("MULTICHAT_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("MULTICHAT_KEY_ALIAS")
                keyPassword = System.getenv("MULTICHAT_KEY_PASSWORD")
            } else {
                storeFile = rootProject.file("multichat.keystore")
                storePassword = "multichat"
                keyAlias = "multichat"
                keyPassword = "multichat"
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("release")
        }
        debug {
            applicationIdSuffix = ".debug"
            signingConfig = signingConfigs.getByName("release")
        }
    }

    sourceSets["main"].assets.srcDir(layout.buildDirectory.dir("generated/webassets"))

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

tasks.named("preBuild") { dependsOn(copyWeb) }

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("androidx.webkit:webkit:1.12.1")
}
