/** 工具链最底层：游戏定位、沙箱加载、章节终点判定。 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const GAMES_DIR = path.join(ROOT, 'games');
export const MAX_PATHS = 200000;
export const MAX_STATES = 400000;

export function listGames() {
  if (!fs.existsSync(GAMES_DIR)) return [];
  return fs.readdirSync(GAMES_DIR, { withFileTypes: true })
    .filter(d => d.isDirectory() && fs.existsSync(path.join(GAMES_DIR, d.name, 'story.js')))
    .map(d => d.name)
    .sort();
}

export function loadGame(id) {
  const file = path.join(GAMES_DIR, id, 'story.js');
  if (!fs.existsSync(file)) throw new Error(`找不到剧本文件：${path.relative(ROOT, file)}`);
  const ctx = vm.createContext({ console });
  vm.runInContext(
    fs.readFileSync(file, 'utf8') + '\n;globalThis.__STORY__ = STORY;',
    ctx,
    { filename: file }
  );
  const story = ctx.__STORY__;
  if (!story || !story.nodes) throw new Error(`${path.relative(ROOT, file)} 里没有导出合法的 STORY 对象`);
  return story;
}

/** 章节终点带 next 时，它是中转站，不是最终结局。 */
export function chapterNext(story, n) {
  const nx = n && n.ending && n.ending.type === 'chapter' && n.ending.next;
  return nx && story.nodes[nx] ? nx : null;
}
