/**
 * Android 端体检、调试与构建发布（基于 Go + MyGo）。
 *
 *   node scripts/android.mjs doctor               检查 JDK / Android SDK / NDK 与 Go 工具链
 *   node scripts/android.mjs dev                  推送到设备或模拟器调试
 *   node scripts/android.mjs build                编译 arm64 APK 并发布到 release/android/
 *
 * 签名说明：
 *   MyGo 从 mygo.json 的 android.keystore 读取正式密钥路径，并从环境变量
 *   MYGO_ANDROID_KEYSTORE_PASSWORD / MYGO_ANDROID_KEY_PASSWORD 读取口令；
 *   若未配置 android.keystore，则自动使用 debug 密钥签名。
 *   脚本同时兼容 METRO_FARE_ANDROID_KEYSTORE / _STORE_PASSWORD / _KEY_PASSWORD 环境变量。
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { root, windows, executable, buildEnvironment, execute, publishArtifact } from './runtime.mjs';

const hasJava = (home) => home && existsSync(path.join(home, 'bin', executable('javac')));
const children = (directory) => {
  try {
    return readdirSync(directory, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => path.join(directory, entry.name));
  } catch { return []; }
};
const firstDirectory = (paths, marker) => paths.filter(Boolean).find((value) => existsSync(path.join(value, marker)));

/**
 * 读取 JDK 主版本号：优先解析 release 文件中的 JAVA_VERSION，避免不同语言环境下
 * `java -version` 输出到 stderr 造成解析失败；不可用时再读取 javac -version。
 */
function javaMajor(home) {
  if (!hasJava(home)) return 0;
  const release = path.join(home, 'release');
  if (existsSync(release)) {
    const matched = readFileSync(release, 'utf8').match(/JAVA_VERSION="(?:1\.)?(\d+)/);
    if (matched) return Number(matched[1]);
  }
  const result = spawnSync(path.join(home, 'bin', executable('javac')), ['-version'], { encoding: 'utf8', windowsHide: true });
  const text = (result.stdout || '') + (result.stderr || '');
  return Number(text.match(/javac\s+(?:1\.)?(\d+)/)?.[1] || text.match(/version "(?:1\.)?(\d+)/)?.[1] || 0);
}

/** 查找 JDK 17 或 21（更高版本可能与当前 Gradle/AGP 不兼容）。 */
function javaHome() {
  if (process.env.METRO_FARE_JAVA_HOME) {
    if (![17, 21].includes(javaMajor(process.env.METRO_FARE_JAVA_HOME))) {
      throw new Error('METRO_FARE_JAVA_HOME 必须指向 JDK 17 或 21。');
    }
    return process.env.METRO_FARE_JAVA_HOME;
  }
  const configured = process.env.JAVA_HOME;
  if ([17, 21].includes(javaMajor(configured))) return configured;
  const homes = [
    ...(configured ? children(path.dirname(configured)) : []),
    ...children(path.join(path.parse(root).root, 'Program Files', 'Java')),
    ...children(path.join(process.env.ProgramFiles || 'C:/Program Files', 'Java')),
    ...children(path.join(process.env.ProgramFiles || 'C:/Program Files', 'Eclipse Adoptium')),
    ...children('/usr/lib/jvm'),
    ...children('/Library/Java/JavaVirtualMachines').map((value) => path.join(value, 'Contents/Home')),
  ];
  const found = [...new Set(homes)]
    .sort((a, b) => Number(/17/.test(b)) - Number(/17/.test(a)))
    .find((home) => [17, 21].includes(javaMajor(home)));
  if (!found) throw new Error('未找到 JDK 17 或 21。请设置 METRO_FARE_JAVA_HOME（不会修改全局 JAVA_HOME）。');
  if (javaMajor(found) !== 17 && configured !== found) {
    console.warn('提示：未检测到 JDK 17，改用 ' + found + '（JDK ' + javaMajor(found) + '）');
  }
  return found;
}

function androidEnvironment() {
  const sdk = firstDirectory([
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    path.join(root, 'build/android/toolchain/android-sdk'),
    path.join(process.env.LOCALAPPDATA || os.homedir(), 'Android/Sdk'),
    path.join(os.homedir(), 'Android/Sdk'),
    path.join(os.homedir(), 'Android/sdk'),
    path.join(os.homedir(), 'Library/Android/sdk'),
  ], 'platform-tools');
  if (!sdk) throw new Error('未找到 Android SDK。请安装 Android Studio / SDK，或设置 ANDROID_HOME。');

  const ndk = firstDirectory([
    process.env.ANDROID_NDK_HOME,
    process.env.NDK_HOME,
    ...children(path.join(sdk, 'ndk')).sort((a, b) => path.basename(b).localeCompare(path.basename(a), undefined, { numeric: true })),
  ], 'source.properties');
  if (!ndk) throw new Error('未找到 Android NDK。请通过 SDK Manager 安装，或设置 ANDROID_NDK_HOME。');

  const java = javaHome();
  const env = buildEnvironment({
    ...process.env,
    JAVA_HOME: java,
    ANDROID_HOME: sdk,
    ANDROID_SDK_ROOT: sdk,
    ANDROID_NDK_HOME: ndk,
    NDK_HOME: ndk,
  });
  const pathKey = Object.keys(env).find((key) => key.toUpperCase() === 'PATH') || 'PATH';
  env[pathKey] = [
    path.join(java, 'bin'),
    path.join(sdk, 'platform-tools'),
    env[pathKey] || '',
  ].filter(Boolean).join(path.delimiter);
  if (windows) env.ProgramData ||= env.ALLUSERSPROFILE || path.join(env.SystemDrive || 'C:', 'ProgramData');

  console.log('Android SDK:', sdk);
  console.log('Android NDK:', ndk);
  console.log('Java:', java, '(JDK ' + javaMajor(java) + ')');
  return { env };
}

function signingEnvironment(env, config) {
  const configuredKeystore = config.android?.keystore || '';
  const customKeystore = env.METRO_FARE_ANDROID_KEYSTORE || '';

  if (customKeystore) {
    if (!existsSync(customKeystore)) throw new Error('配置的 Android keystore 文件不存在。');
    if (!env.MYGO_ANDROID_KEYSTORE_PASSWORD && env.METRO_FARE_ANDROID_STORE_PASSWORD) {
      env.MYGO_ANDROID_KEYSTORE_PASSWORD = env.METRO_FARE_ANDROID_STORE_PASSWORD;
    }
    if (!env.MYGO_ANDROID_KEY_PASSWORD && env.METRO_FARE_ANDROID_KEY_PASSWORD) {
      env.MYGO_ANDROID_KEY_PASSWORD = env.METRO_FARE_ANDROID_KEY_PASSWORD;
    }
    if (!configuredKeystore) {
      console.warn('提示：MyGo 从 mygo.json 的 android.keystore 读取正式签名密钥路径；当前未配置，将使用 debug 密钥签名。');
    }
  }

  if (configuredKeystore) {
    if (!env.MYGO_ANDROID_KEYSTORE_PASSWORD) {
      throw new Error('mygo.json 已配置 android.keystore，请提供 MYGO_ANDROID_KEYSTORE_PASSWORD 环境变量。');
    }
    return env;
  }

  const debugKeystore = path.join(os.homedir(), '.android', 'debug.keystore');
  if (existsSync(debugKeystore)) {
    console.warn('提示：未配置正式签名密钥，MyGo 将使用 debug 密钥签名（仅适合测试；正式分发请先配置 android.keystore）。');
  }
  return env;
}

function resolveBuildPlatform(args) {
  const archMap = { aarch64: 'arm64', arm64: 'arm64', x86_64: 'amd64', amd64: 'amd64', armv7: 'arm' };
  let platform = 'android/arm64';
  const passThrough = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--apk') continue;
    if (arg === '--target' || arg === '-t') {
      const value = args[++i];
      if (!archMap[value]) throw new Error('不支持的 Android 架构：' + value);
      platform = 'android/' + archMap[value];
      continue;
    }
    if (arg.startsWith('--target=')) {
      const value = arg.slice(9);
      if (!archMap[value]) throw new Error('不支持的 Android 架构：' + value);
      platform = 'android/' + archMap[value];
      continue;
    }
    if (arg === '-platform' && args[i + 1]) {
      platform = args[++i];
      continue;
    }
    passThrough.push(arg);
  }
  return { platform, passThrough };
}

function findApk(directory, preferredName) {
  const preferred = path.join(directory, preferredName);
  if (existsSync(preferred)) return preferred;
  const entries = readdirSync(directory, { withFileTypes: true });
  const file = entries.find((entry) => entry.isFile() && entry.name.endsWith('.apk'));
  if (file) return path.join(directory, file.name);
  for (const entry of entries) {
    if (entry.isDirectory()) {
      const found = findApk(path.join(directory, entry.name), preferredName);
      if (found) return found;
    }
  }
  return undefined;
}

try {
  const [command = 'build', ...args] = process.argv.slice(2);
  if (!['doctor', 'dev', 'build'].includes(command)) {
    throw new Error('用法：node scripts/android.mjs doctor|dev|build');
  }
  const config = JSON.parse(readFileSync(path.join(root, 'mygo.json'), 'utf8'));
  const version = config.version || JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  const slug = config.slug || 'metro-fare';
  const { env } = androidEnvironment();

  if (command === 'doctor') {
    execute('go', ['tool', 'mygo', 'doctor'], { env, cwd: root });
  } else if (command === 'dev') {
    execute('go', ['tool', 'mygo', 'dev', '-platform', 'android', ...args], { env, cwd: root });
  } else {
    signingEnvironment(env, config);
    const { platform, passThrough } = resolveBuildPlatform(args);
    const startedAt = Date.now();
    execute('go', ['tool', 'mygo', 'build', '-platform', platform, ...passThrough], { env, cwd: root });
    const elapsedSeconds = ((Date.now() - startedAt) / 1000).toFixed(2);

    const outputDir = path.join(root, 'dist/android');
    if (!existsSync(outputDir)) throw new Error('APK 输出目录不存在：' + outputDir);
    const apk = findApk(outputDir, slug + '-' + version + '.apk');
    if (!apk) throw new Error('在 ' + outputDir + ' 下未找到 APK 文件。');

    const info = publishArtifact(
      apk,
      path.join(root, 'release/android/地铁票价对比.apk'),
      '地铁票价对比 ' + version + ' Android APK (' + platform + ')\n',
    );
    console.log('已发布 release/android/地铁票价对比.apk（'
      + (info.size / 1024 / 1024).toFixed(2) + ' MB，' + info.size + ' 字节，sha256 '
      + info.digest.slice(0, 16) + '…，耗时 ' + elapsedSeconds + ' 秒）');
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
