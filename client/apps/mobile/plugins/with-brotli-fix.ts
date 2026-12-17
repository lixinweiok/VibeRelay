import { withAppBuildGradle, type ConfigPlugin } from "expo/config-plugins";

/**
 * Fresco / hot-updater 都内置了 org.brotli.dec 类，而 expo 模块会传递引入
 * 旧版 org.brotli:dec:0.1.2，导致 :app 出现 Duplicate class 构建失败。
 * 在生成的 android/app/build.gradle 中排除旧版 brotli，保留 hot-updater 自带的
 * brotli-dec-1.2.0.jar。该修复必须通过 config plugin 注入，因为 android/ 是
 * prebuild 生成物（不入库），直接改文件会在下次 prebuild 时丢失。
 */
const withBrotliFix: ConfigPlugin = (config) => {
  return withAppBuildGradle(config, (cfg) => {
    const marker = "// [with-brotli-fix]";
    if (cfg.modResults.contents.includes(marker)) {
      return cfg;
    }
    const snippet = `
    // [with-brotli-fix] Fresco/hot-updater bundle org.brotli.dec classes; drop the duplicate org.brotli:dec from expo module.
    configurations.configureEach {
        exclude group: "org.brotli", module: "dec"
    }
`;
    cfg.modResults.contents = cfg.modResults.contents.replace(
      "dependencies {",
      "dependencies {" + snippet,
    );
    return cfg;
  });
};

export default withBrotliFix;
