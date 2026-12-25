import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const windows = process.platform === 'win32';
export const executable = (name) => name + (windows ? '.exe' : '');

/** 可选的外部工具链默认目录（不写死本机路径，交由系统环境与标准目录解析）。 */
export function toolchainDefaults() {
  return {};
}

/** 查找包含 go 可执行文件的目录（优先使用已有 GOROOT，再检查常见安装位置）。 */
export function goBinDirs(env = process.env) {
  const candidates = [
    env.GOROOT && path.join(env.GOROOT, 'bin'),
    windows ? 'C:/Go/bin' : '/usr/local/go/bin',
    path.join(os.homedir(), 'go', 'bin'),
    path.join(os.homedir(), '.local', 'go', 'bin'),
  ];
  return [...new Set(candidates.filter(Boolean))]
    .filter((dir) => existsSync(path.join(dir, executable('go'))));
}

/**
 * 构建子进程需要的环境变量：保持 GOTOOLCHAIN=auto 并确保 go 可执行文件在 PATH 中，
 * 使一键打包与手工在终端执行获得一致结果。
 */
export function buildEnvironment(baseEnv = process.env) {
  const env = { ...baseEnv };
  for (const [key, fallback] of Object.entries(toolchainDefaults())) {
    if (!env[key] && existsSync(fallback)) env[key] = fallback;
  }
  env.GOTOOLCHAIN ||= 'auto';
  const pathKey = Object.keys(env).find((key) => key.toUpperCase() === 'PATH') || 'PATH';
  const existing = String(env[pathKey] || '').split(path.delimiter).filter(Boolean);
  const goDirs = goBinDirs(env).filter((dir) => !existing.includes(dir));
  if (goDirs.length) env[pathKey] = [...goDirs, ...existing].join(path.delimiter);
  if (windows) {
    env.ProgramData ||= env.ALLUSERSPROFILE || path.join(env.SystemDrive || 'C:', 'ProgramData');
  }
  return env;
}

export function execute(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit', windowsHide: true, ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(command + ' failed with exit code ' + result.status);
}

/** 生成离线查询网页。 */
export function runBuild() {
  execute(process.execPath, [path.join(root, 'scripts/web.mjs')]);
  return process.execPath;
}

/** 计算并记录单次构建产物的 SHA-256 校验值。 */
export function writeChecksum(file, description) {
  const digest = createHash('sha256').update(readFileSync(file)).digest('hex');
  const checks = path.join(root, 'workfiles/build-checksums');
  mkdirSync(checks, { recursive: true });
  writeFileSync(path.join(checks, path.basename(file) + '.sha256'), description + 'SHA256 ' + digest + '\n');
  return { digest, size: statSync(file).size };
}

/** 复制构建产物到发布目录并写入校验记录。 */
export function publishArtifact(source, target, description) {
  mkdirSync(path.dirname(target), { recursive: true });
  copyFileSync(source, target);
  return { target, ...writeChecksum(target, description) };
}
