#!/usr/bin/env bash
# 打正式包（Android release APK）：本机专用，产物不经 CI 分发。
#
# 流程：expo prebuild 把 app.json 同步进原生工程（android/ 是生成物、不入库，
# 所以签名注入必须每次 prebuild 之后重做）→ 给 build.gradle 注入 release 签名
# （密钥在 android/app/keystore.properties 与 release.keystore，均不入库，
# 备份在 ~/learna-release-keystore-backup/，丢失将无法同签名升级安装）→
# gradle assembleRelease → 拷贝到 dist/ 并带日期命名。
#
# 注意：EXPO_PUBLIC_* 在打包时内联进 JS。本脚本不改 .env.local，但会拦下指向
# 本机或局域网的 API 地址，见下面的前置检查。
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)" # apps/mobile
cd "$ROOT"

# 正式包默认不展示开发预览入口；调用方显式指定时才允许覆盖。
export EXPO_PUBLIC_GPU_PREVIEW_ENABLED="${EXPO_PUBLIC_GPU_PREVIEW_ENABLED:-false}"

# 正式包把 API 地址内联进 JS，打错了照样能装上、能启动，只是所有请求打向本机或局域网，
# 现场表现是「页面还显示着缓存、点进去没反应」，和线上故障几乎分不开。
# 2026-12-10 差点打出这样一个包（.env.local 当时是 http://localhost:3000），所以这里拦住。
# .env.local 排在后面：两者都有该变量时以 .env.local 为准，与 Expo 的加载优先级一致。
# cat 不存在的文件会返回非 0，set -o pipefail 下会把整个管道打成失败，所以兜一层 || true。
api_line="$(cat .env .env.local 2>/dev/null | grep -E '^EXPO_PUBLIC_API_BASE_URL=' | tail -1 || true)"
if [ -z "$api_line" ]; then
  echo "ERROR: .env.local / .env 里没有 EXPO_PUBLIC_API_BASE_URL，正式包会连不上后端" >&2
  exit 1
fi
case "$api_line" in
  EXPO_PUBLIC_API_BASE_URL=https://*) ;;
  *)
    echo "ERROR: 正式包的 API 地址必须是 https 的产线地址，当前是 ${api_line#*=}" >&2
    exit 1
    ;;
esac
case "$api_line" in
  *localhost*|*127.0.0.1*|*://0.0.0.0*|*192.168.*|*://10.*|*://172.1[6-9].*|*://172.2[0-9].*|*://172.3[01].*)
    echo "ERROR: 正式包的 API 地址指向本机或局域网（${api_line#*=}），装到手机上连不到后端" >&2
    exit 1
    ;;
esac
echo "  正式包 API 地址: ${api_line#*=}"

if [ ! -f keys/keystore.properties ]; then
  echo "ERROR: 缺 keys/keystore.properties（release 签名密钥参数）" >&2
  exit 1
fi

echo "[1/3] expo prebuild 同步 app.json → 原生工程"
npx expo prebuild -p android --no-install >/dev/null

echo "[2/3] 注入 release 签名"
python3 - <<'PY'
import pathlib
import re

gradle_path = pathlib.Path('android/app/build.gradle')
src = gradle_path.read_text()
if 'shixizhi release signing' in src:
    print('  签名配置已存在，跳过')
else:
    anchor = 'signingConfigs {\n        debug {'
    injected = (
        'signingConfigs {\n'
        '        // shixizhi release signing：密钥在 apps/mobile/keys/（gitignored，不在 prebuild 生成树里，否则会被清掉）\n'
        '        def ksProps = new Properties()\n'
        '        def ksFile = rootProject.file("../keys/keystore.properties")\n'
        '        if (ksFile.exists()) {\n'
        '            ksFile.withInputStream { ksProps.load(it) }\n'
        '            release {\n'
        '                storeFile rootProject.file("../keys/${ksProps[\'storeFile\']}")\n'
        '                storePassword ksProps[\'storePassword\']\n'
        '                keyAlias ksProps[\'keyAlias\']\n'
        '                keyPassword ksProps[\'keyPassword\']\n'
        '            }\n'
        '        }\n'
        '        debug {'
    )
    assert anchor in src, 'build.gradle 模板变化，需更新签名注入锚点'
    src = src.replace(anchor, injected, 1)
    # 只在 buildTypes 里替换：上面刚注入的 signingConfigs.release { } 也叫 release，
    # 旧正则从它开始匹配，结果把 debug 构建类型改成了 release 签名、release 仍是 debug 签名。
    src, replaced = re.subn(
        r'(buildTypes \{[\s\S]*?release \{[\s\S]*?)signingConfig signingConfigs\.debug',
        r'\1signingConfig signingConfigs.release',
        src,
        count=1,
    )
    assert replaced == 1, 'build.gradle 模板变化，release 构建类型未切到 release 签名'
    build_types = src[src.index('buildTypes {'):]
    assert re.search(r'\bdebug \{[^}]*signingConfig signingConfigs\.debug', build_types), 'debug 构建类型的签名被误改'
    gradle_path.write_text(src)
    print('  已注入')
PY

echo "[3/3] gradle assembleRelease"
# 本机无常驻 JDK，用 Android Studio 自带 JBR
export JAVA_HOME="${JAVA_HOME:-/Applications/Android Studio.app/Contents/jbr/Contents/Home}"
./android/gradlew -p android assembleRelease

# 产物必须是 release 密钥签名。上面的替换曾经正则误匹配，两周内的「正式包」全是调试签名，
# 直到拿去覆盖安装才发现；这里用 apksigner 硬性拦截。
SDK_ROOT="${ANDROID_SDK_ROOT:-$HOME/Library/Android/sdk}"
APKSIGNER="$(ls -d "$SDK_ROOT"/build-tools/*/apksigner 2>/dev/null | sort -V | tail -1)"
if [ -z "$APKSIGNER" ] || "$APKSIGNER" verify --print-certs android/app/build/outputs/apk/release/app-release.apk | grep -q 'CN=Android Debug'; then
  echo "ERROR: 产物不是 release 密钥签名（或 apksigner 不可用），拒绝输出" >&2
  exit 1
fi
echo "  产物签名: $("$APKSIGNER" verify --print-certs android/app/build/outputs/apk/release/app-release.apk | grep -E 'certificate DN' | head -1 | sed -E 's/.*certificate DN: //')"

mkdir -p dist
out="dist/shixizhi-release-$(date +%Y%m%d).apk"
cp -v android/app/build/outputs/apk/release/app-release.apk "$out"
echo "完成：$ROOT/$out"
