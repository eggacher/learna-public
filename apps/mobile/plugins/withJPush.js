/**
 * 极光 JPush 的安卓原生配置（S9 C 步）。
 *
 * 为什么需要插件：`jpush-react-native` 的库 manifest 里写了
 * `<meta-data android:name="JPUSH_APPKEY" android:value="${JPUSH_APPKEY}" />`
 * （`JPUSH_CHANNEL` 同理），合并 manifest 时必须由 app 侧提供占位符值，
 * 否则 `processDebugMainManifest` 直接失败。
 *
 * 为什么不在 android/app/build.gradle 里手改：`android/` 是 prebuild 产物且不入库，
 * 手改会在下次 `expo prebuild` 时被抹掉。插件让这条配置可重放。
 *
 * AppKey 来源优先级：`EXPO_PUBLIC_JPUSH_APP_KEY` 环境变量 → `app.json` 的 `expo.extra.jpushAppKey`。
 * AppKey 是公开标识（会被打进安装包），不是密钥；Master Secret 绝不能出现在这里。
 */
const { withAppBuildGradle } = require("expo/config-plugins");

/** 占位符标记：已经注入过就不再重复插入（prebuild 可能多次运行）。 */
const MARKER = "// @generated jpush-manifest-placeholders";

function readAppKey(config) {
  const fromEnv = process.env.EXPO_PUBLIC_JPUSH_APP_KEY;
  if (typeof fromEnv === "string" && fromEnv.trim()) {
    return fromEnv.trim();
  }
  const fromExtra = config.extra && config.extra.jpushAppKey;
  return typeof fromExtra === "string" ? fromExtra.trim() : "";
}

function withJpushManifestPlaceholders(config) {
  const appKey = readAppKey(config);
  if (!appKey) {
    // 没有 AppKey 时不注入：让构建在合并 manifest 时明确报错，
    // 而不是编一个假 key 让推送静默失效（与后端缺凭据拒绝启动同一套口径）。
    console.warn(
      "[withJPush] 未设置 EXPO_PUBLIC_JPUSH_APP_KEY（或 app.json extra.jpushAppKey），安卓构建会在 manifest 合并阶段失败",
    );
    return config;
  }

  return withAppBuildGradle(config, (gradleConfig) => {
    const contents = gradleConfig.modResults.contents;
    if (contents.includes(MARKER)) {
      return gradleConfig;
    }
    // 插到 defaultConfig { 之后的第一行，placeholders 在 defaultConfig 内才生效
    const injected = contents.replace(
      /defaultConfig\s*\{/,
      `defaultConfig {\n        ${MARKER}\n        manifestPlaceholders = [JPUSH_APPKEY: "${appKey}", JPUSH_CHANNEL: "default"]`,
    );
    if (injected === contents) {
      throw new Error("[withJPush] 没找到 defaultConfig 块，app/build.gradle 结构可能变了");
    }
    gradleConfig.modResults.contents = injected;
    return gradleConfig;
  });
}

module.exports = withJpushManifestPlaceholders;
