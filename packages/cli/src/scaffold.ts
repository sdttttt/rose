/**
 * `rose new` — scaffold a runnable project into an empty directory.
 *
 * The scaffold is validated with `loadProject` before reporting success, so
 * `rose new` can never produce a project that `rose check` would reject.
 */

import { mkdir, readdir, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import type { CheckIo } from './check';
import { consoleIo } from './run';
import { generatePlaceholderWav, PLACEHOLDER_IMAGE_SVG } from './media';
import { loadProject } from './project';

export interface NewOptions {
  title?: string;
}

function slugify(value: string): string {
  const slug = value
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((part) => part.length > 0)
    .join('-')
    .replace(/^-+|-+$/g, '');
  return slug.length > 0 ? slug : 'rose-game';
}

function renderManifest(title: string, id: string): string {
  const manifest = {
    format: 'rose-game/1',
    id,
    version: 1,
    title,
    entry: 'opening',
    characters: {
      narrator: { name: '旁白', color: '#9fb3c8' },
    },
    theme: {
      accentColor: '#ffd166',
    },
    titleScreen: {
      eyebrow: 'ROSE ENGINE',
      heading: title,
      description: '一个只靠配置文件驱动的视觉小说。',
      startLabel: '开始',
      hint: '点击开始 · 点击画面推进对话 · 右上角可自动 / 快进 / 菜单',
    },
    expr: 'js',
  };
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

const OPENING_SCENE = `${JSON.stringify(
  [
    { op: 'audio.bgm', asset: 'bgm-open', loop: true, fadeMs: 800 },
    { op: 'bg', asset: 'opening', transition: { type: 'fade', durationMs: 800 } },
    { op: 'fade', to: 'clear', durationMs: 600 },
    { op: 'say', speaker: 'narrator', text: '这是你的第一个场景。' },
    {
      op: 'say',
      speaker: 'narrator',
      text: '编辑 story/scenes/opening.json 继续创作，然后运行 rose check 校验。',
    },
    { op: 'end' },
  ],
  null,
  2,
)}\n`;

const README = `# ${'{{TITLE}}'}

由 \`rose new\` 创建的 rose 视觉小说项目。

## 目录

- \`game.json\` — 项目清单：标题、角色、主题、标题画面、资源声明。
- \`story/scenes/*.json\` — 场景，每份文件是一个 SourceCommand 数组。
- \`assets/images|audio/\` — 素材；清单未声明 \`assets\` 时按目录自动扫描。

## 常用命令

\`\`\`bash
rose check  <dir>   # 校验项目
rose dev    <dir>   # 开发服务器
rose build  <dir>   # 构建静态站点到 dist/
\`\`\`
`;

const GITIGNORE = `node_modules/
dist/
.rose-desktop/
dist-desktop/
`;

/** Creates the scaffold. Returns 0 on success, 1 when the target is unusable. */
export async function runNew(
  projectDir: string,
  options: NewOptions = {},
  io: CheckIo = consoleIo,
): Promise<number> {
  const dir = path.resolve(projectDir);
  const title = options.title ?? path.basename(dir);

  let existing: string[] = [];
  try {
    existing = await readdir(dir);
  } catch {
    // Directory may not exist yet; mkdir below handles it.
  }
  if (existing.length > 0) {
    io.error(`目标目录不是空的：${dir}（rose new 需要一个空目录）`);
    return 1;
  }

  const id = slugify(path.basename(dir));
  const files: Array<[string, string | Uint8Array]> = [
    ['game.json', renderManifest(title, id)],
    ['story/scenes/opening.json', OPENING_SCENE],
    ['assets/images/opening.svg', PLACEHOLDER_IMAGE_SVG],
    ['assets/audio/bgm-open.wav', generatePlaceholderWav()],
    ['README.md', README.split('{{TITLE}}').join(title)],
    ['.gitignore', GITIGNORE],
  ];
  for (const [relative, content] of files) {
    const file = path.join(dir, relative);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, content);
  }

  // Self-check: a scaffolded project must load cleanly.
  const project = await loadProject(dir);
  io.log(`✔ 已创建项目：${project.manifest.title}（id: ${project.manifest.id}）`);
  io.log(`接下来：`);
  io.log(`  rose dev ${dir}`);
  io.log(`  rose check ${dir}`);
  io.log(`  rose build ${dir}`);
  return 0;
}
