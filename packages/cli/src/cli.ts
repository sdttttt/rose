/**
 * CLI argument parsing and command dispatch, kept free of side effects so
 * tests can drive `runCli` directly.
 */

import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { runBuild } from './build';
import { consoleIo, type CheckIo } from './run';
import { runDev } from './dev';
import { runNew } from './scaffold';
import { runCheck } from './check';

const USAGE = `rose — 通过配置文件生成游戏的 rose CLI

用法：
  rose check <dir>                   校验项目（清单 / 场景 / 资源 / 剧本编译）
  rose dev <dir> [--port N]          启动开发服务器
  rose build <dir> [--out-dir DIR] [--desktop]
                                     构建可部署的静态站点（默认 dist/）；--desktop 追加导出桌面应用（需 Rust 工具链）
  rose new <dir> [--title TITLE]     在空目录创建新项目脚手架
  rose help                          显示本帮助
  rose version                       显示版本号

项目目录布局：
  <dir>/game.json             项目清单（rose-game/1）
  <dir>/story/scenes/*.json   场景文件（SourceCommand 数组）
  <dir>/assets/images|audio/  素材；清单未声明 assets 时自动扫描

<dir> 缺省为当前目录。`;

const VALUE_FLAGS = new Set(['--port', '--out-dir', '--title']);

interface ParsedArgs {
  command?: string;
  positional: string[];
  flags: Map<string, string | boolean>;
}

function parseArgs(argv: string[]): ParsedArgs {
  const positional: string[] = [];
  const flags = new Map<string, string | boolean>();
  let command: string | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === undefined) break;
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq >= 0) {
        flags.set(arg.slice(2, eq), arg.slice(eq + 1));
        continue;
      }
      const value = argv[index + 1];
      if (VALUE_FLAGS.has(arg) && value !== undefined && !value.startsWith('--')) {
        flags.set(arg.slice(2), value);
        index += 1;
      } else {
        flags.set(arg.slice(2), true);
      }
      continue;
    }
    if (command === undefined) command = arg;
    else positional.push(arg);
  }
  return { command, positional, flags };
}

/**
 * Build-time version injection: `scripts/build-cli.ts` passes
 * `--define process.ROSE_VERSION="..."` when compiling the standalone
 * binary. When missing (running from source), fall back to package.json.
 */
function buildTimeVersion(): string | undefined {
  if (typeof process === 'undefined') return undefined;
  return (process as { ROSE_VERSION?: string }).ROSE_VERSION;
}

export async function readCliVersion(): Promise<string> {
  const injected = buildTimeVersion();
  if (injected !== undefined && injected !== '') return injected;
  try {
    const parsed: unknown = JSON.parse(
      await readFile(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8'),
    );
    if (typeof parsed === 'object' && parsed !== null && 'version' in parsed) {
      const version = (parsed as { version?: unknown }).version;
      if (typeof version === 'string') return version;
    }
  } catch {
    // Fall through to the placeholder (compiled binaries).
  }
  return '0.0.0-dev';
}

export async function runCli(argv: string[], io: CheckIo = consoleIo): Promise<number> {
  if (argv.some((arg) => arg === '--help' || arg === '-h' || arg === 'help')) {
    io.log(USAGE);
    return 0;
  }
  const { command, positional, flags } = parseArgs(argv);
  if (command === undefined) {
    io.error('缺少命令。');
    io.log(USAGE);
    return 2;
  }
  if (command === 'version') {
    io.log(`rose v${await readCliVersion()}`);
    return 0;
  }

  const dir = positional[0] ?? process.cwd();
  const portValue = flags.get('port');
  const port =
    typeof portValue === 'string' && /^\d+$/.test(portValue) ? Number(portValue) : undefined;

  switch (command) {
    case 'check':
      return runCheck(dir, io);
    case 'dev': {
      const options = port === undefined ? {} : { port };
      return runDev(dir, options, io);
    }
    case 'build': {
      const outDir = flags.get('out-dir');
      return runBuild(
        dir,
        {
          ...(typeof outDir === 'string' ? { outDir } : {}),
          ...(flags.get('desktop') === true ? { desktop: true } : {}),
        },
        io,
      );
    }
    case 'new': {
      const title = flags.get('title');
      return runNew(dir, typeof title === 'string' ? { title } : {}, io);
    }
    default:
      io.error(`未知命令：${command}`);
      io.log(USAGE);
      return 2;
  }
}
