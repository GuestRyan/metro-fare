import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { root, execute, buildEnvironment, publishArtifact } from './runtime.mjs';

try {
  const [command = 'dev', ...args] = process.argv.slice(2);
  if (!['dev', 'build'].includes(command)) {
    throw new Error('用法：node scripts/desktop.mjs dev|build [--installer]');
  }
  const installer = args.includes('--installer');
  const extraArgs = args.filter((value) => value !== '--installer');
  const env = buildEnvironment();
  const config = JSON.parse(readFileSync(path.join(root, 'mygo.json'), 'utf8'));
  const version = config.version || JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  const appName = config.windows?.displayName || config.name || '里程票价查询';
  const slug = config.slug || 'metro-fare';

  const mygoArgs = command === 'dev'
    ? ['tool', 'mygo', 'dev', ...extraArgs]
    : ['tool', 'mygo', 'build', '-platform', 'windows/amd64', ...(installer ? [] : ['-skip-installer']), ...extraArgs];

  const startedAt = Date.now();
  execute('go', mygoArgs, { env, cwd: root });
  const elapsedSeconds = ((Date.now() - startedAt) / 1000).toFixed(2);

  if (command === 'build') {
    const targetDir = path.join(root, 'dist/windows-amd64');
    const exeName = appName + '.exe';
    const exe = path.join(targetDir, exeName);
    if (!existsSync(exe)) throw new Error('没有找到编译后的程序：' + exe);
    const outputDir = path.join(root, 'release/windows');
    const info = publishArtifact(
      exe,
      path.join(outputDir, '里程票价查询.exe'),
      '里程票价查询 ' + version + '\n',
    );
    if (installer) {
      const expectedPrefix = slug + '-setup-' + version + '-';
      const setup = readdirSync(targetDir).find((name) =>
        name.toLowerCase().endsWith('.exe')
        && (name.startsWith(expectedPrefix) || /-setup.*\.exe$/i.test(name)));
      if (!setup) throw new Error('没有找到 NSIS 安装包（预期位于 ' + targetDir + '）');
      const setupInfo = publishArtifact(
        path.join(targetDir, setup),
        path.join(outputDir, setup),
        '里程票价查询 安装包 ' + version + '\n',
      );
      console.log('已发布安装包 ' + setup + '，' + setupInfo.size + ' 字节，sha256 ' + setupInfo.digest.slice(0, 16) + '…');
    }
    console.log('已发布里程票价查询 ' + version + '（'
      + (info.size / 1024 / 1024).toFixed(2) + ' MB，' + info.size + ' 字节，sha256 '
      + info.digest.slice(0, 16) + '…，耗时 ' + elapsedSeconds + ' 秒）');
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
