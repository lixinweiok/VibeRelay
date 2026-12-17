import type { ConfigContext, ExpoConfig } from "expo/config";

export default function appConfig(_context: ConfigContext): ExpoConfig {
  return {
    name: "deepseek遥控器",
    slug: "deepseek-remote",
    version: "1.6.1",
    orientation: "portrait",
    icon: "./assets/images/icon.png",
    scheme: "deepseek-remote",
    userInterfaceStyle: "automatic",
    ios: {
      icon: "./assets/images/icon.png",
      bundleIdentifier: "com.gronstudio.deepseekremote",
      supportsTablet: true,
      infoPlist: {
        NSAppTransportSecurity: {
          NSAllowsArbitraryLoads: true,
          NSAllowsLocalNetworking: true,
        },
        ITSAppUsesNonExemptEncryption: false,
        NSLocalNetworkUsageDescription:
          "DeepSeek Remote uses the local network to connect this device to the DeepSeek Remote server running on your computer.",
        "UISupportedInterfaceOrientations~ipad": [
          "UIInterfaceOrientationPortrait",
          "UIInterfaceOrientationPortraitUpsideDown",
          "UIInterfaceOrientationLandscapeLeft",
          "UIInterfaceOrientationLandscapeRight",
        ],
      },
    },
    android: {
      adaptiveIcon: {
        backgroundColor: "#D8D8D9",
        foregroundImage: "./assets/images/android-icon-foreground.png",
        monochromeImage: "./assets/images/android-icon-monochrome.png",
      },
      googleServicesFile: "./google-services.json",
      predictiveBackGestureEnabled: false,
      package: "com.gronstudio.deepseekremote",
      permissions: [
        "android.permission.CAMERA",
        "android.permission.POST_NOTIFICATIONS",
      ],
    },
    web: {
      output: "static",
      favicon: "./assets/images/favicon.png",
    },
    plugins: [
      "expo-router",
      [
        "expo-dev-client",
        {
          launchMode: "most-recent",
        },
      ],
      [
        "expo-splash-screen",
        {
          backgroundColor: "#EFEFEF",
          image: "./assets/images/splash-screen.png",
          imageWidth: 300,
          resizeMode: "cover",
          android: {
            image: "./assets/images/splash-icon-android.png",
            imageWidth: 200,
            resizeMode: "contain",
          },
          ios: {
            image: "./assets/images/splash-screen.png",
            resizeMode: "cover",
          },
        },
      ],
      [
        "expo-camera",
        {
          cameraPermission:
            "DeepSeek Remote uses the camera to scan QR codes that contain your local relay server address, for example to connect this device to the DeepSeek Remote server running on your computer.",
          microphonePermission: false,
          recordAudioAndroid: false,
          barcodeScannerEnabled: true,
        },
      ],
      [
        "expo-image-picker",
        {
          photosPermission:
            "DeepSeek Remote uses photo library access so you can attach images to a Codex chat, for example to ask Codex to inspect a screenshot.",
          microphonePermission: false,
        },
      ],
      "expo-font",
      "expo-image",
      "expo-notifications",
      "expo-system-ui",
      "expo-web-browser",
      "@hot-updater/react-native",
      "./plugins/with-brotli-fix",
      "react-native-enriched-markdown",
      [
        "expo-secure-store",
        {
          faceIDPermission: false,
        },
      ],
      [
        "expo-build-properties",
        {
          ios: {
            deploymentTarget: "16.4",
          },
          android: {
            buildArchs: ["arm64-v8a"],
            usesCleartextTraffic: true,
          },
        },
      ],
    ],
    experiments: {
      typedRoutes: true,
      reactCompiler: true,
    },
    extra: {
      router: {},
      eas: {
        projectId: "6659e28f-2ac7-4055-8f56-7b4ca5e65847",
      },
    },
  };
}
