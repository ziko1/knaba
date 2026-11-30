plugins { id("com.android.application"); id("org.jetbrains.kotlin.android") }
// Keep the repository's canonical source paths for the connected app and its tests.
// The offline source set contains just the console and its direct dependencies.
val canonicalSources = layout.projectDirectory.dir("src/main/java")
val offlineSources = layout.buildDirectory.dir("showcase-sources")
val prepareShowcaseSources = tasks.register<Sync>("prepareShowcaseSources") {
    from(canonicalSources) {
        include("**/Console*.kt", "**/DemoConsoleTransport.java", "**/Erp*.java", "**/ErpConsoleActivity.kt",
            "**/KnabaTheme.kt", "**/LanguagePolicy.java", "**/NativeLocale.kt", "**/RoleWorkspaceRouting.kt",
            "**/SecureStore.kt", "**/GenerationFence.java", "**/NativeTrackingPolicy.java")
    }
    into(offlineSources)
}
val parallelPartnerTest = providers.gradleProperty("knabaParallelPartnerTest").orNull == "true"
val partnerDiscoveryHost = providers.gradleProperty("knabaPartnerDiscoveryHost").orNull
val partnerPreviewBuild = providers.gradleProperty("knabaPartnerPreviewBuild").orNull?.let { value ->
    val build = value.toIntOrNull()
    require(build != null && build in 16..2100000000 && build.toString() == value && partnerDiscoveryHost != null) {
        "knabaPartnerPreviewBuild requires a partner discovery host and a decimal build number from 16 to 2100000000"
    }
    build
}
if (partnerDiscoveryHost != null) {
    require(parallelPartnerTest) { "knabaPartnerDiscoveryHost requires knabaParallelPartnerTest=true" }
    require(Regex("""[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.knaba\.de""").matches(partnerDiscoveryHost)) {
        "knabaPartnerDiscoveryHost must be a lowercase DNS label under knaba.de"
    }
}
android {
    namespace = "de.knaba.mobile"
    compileSdk = 36
    defaultConfig {
        applicationId = "de.knaba.mobile"
        minSdk = 31
        targetSdk = 36
        versionCode = 12
        versionName = "0.6.2"
        buildConfigField("boolean", "SHOWCASE_ONLY", "false")
        buildConfigField("boolean", "PARTNER_TEST_ONLY", "false")
        buildConfigField("String", "PARTNER_DISCOVERY_HOST", "null")
    }
    buildFeatures { buildConfig = true }
    bundle { language { enableSplit = false } }
    buildTypes {
        debug {
            buildConfigField("boolean", "PARTNER_TEST_ONLY", parallelPartnerTest.toString())
            partnerDiscoveryHost?.let { host -> buildConfigField("String", "PARTNER_DISCOVERY_HOST", "\"$host\"") }
            applicationIdSuffix = when {
                partnerPreviewBuild != null -> ".partner.preview$partnerPreviewBuild"
                parallelPartnerTest -> ".partner.test"
                else -> ".test"
            }
            versionNameSuffix = "-test"
            manifestPlaceholders["appLabel"] = when {
                partnerPreviewBuild != null -> "KNABA Partner $partnerPreviewBuild"
                parallelPartnerTest -> "KNABA Partner Test"
                else -> "KNABA Test"
            }
        }
        release { isMinifyEnabled = false; manifestPlaceholders["appLabel"] = "@string/app_name" }
        create("showcase") {
            initWith(getByName("release"))
            isDebuggable = false
            applicationIdSuffix = ".showcase17"
            versionNameSuffix = "-demo.17"
            manifestPlaceholders["appLabel"] = "KNABA Demo"
            buildConfigField("boolean", "SHOWCASE_ONLY", "true")
        }
    }
    sourceSets {
        getByName("main").manifest.srcFile("src/shared/AndroidManifest.xml")
        getByName("main").java.setSrcDirs(emptyList<String>())
        listOf("debug", "release").forEach { buildType ->
            getByName(buildType).manifest.srcFile("src/main/AndroidManifest.xml")
            getByName(buildType).java.srcDirs(canonicalSources, "src/connected/java")
        }
        getByName("showcase").java.srcDir(offlineSources.get().asFile)
    }
    testOptions {
        unitTests.isIncludeAndroidResources = true
        unitTests.all {
            it.systemProperty("robolectric.dependency.repo.url", "https://maven-central.storage-download.googleapis.com/maven2")
            it.maxHeapSize = "2g"
        }
    }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    kotlinOptions { jvmTarget = "17" }
}
tasks.matching { it.name == "preShowcaseBuild" }.configureEach { dependsOn(prepareShowcaseSources) }
androidComponents.onVariants(androidComponents.selector().withBuildType("showcase")) { variant ->
    variant.outputs.forEach { it.versionCode.set(17) }
}
// Only the separately issued partner debug APK advances beyond the ordinary build.
androidComponents.onVariants(androidComponents.selector().withBuildType("debug")) { variant ->
    if (partnerDiscoveryHost != null) {
        for (output in variant.outputs) {
            val partnerBuild = partnerPreviewBuild ?: 15
            require(partnerBuild > output.versionCode.get()) { "Partner build must advance the base version" }
            output.versionCode.set(partnerBuild)
            output.versionName.set(output.versionName.get() + "." + (partnerPreviewBuild ?: 2))
        }
    }
}
dependencies {
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.robolectric:robolectric:4.16.1")
}
