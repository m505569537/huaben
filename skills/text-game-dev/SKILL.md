---
name: text-game-dev
description: Use when building, extending, balancing, debugging, or publishing a Chinese text-based narrative game (文字剧情游戏 / 文字养成 / 宫斗 / 乙女向 / 多结局分支剧情) with the huaben engine. Covers writing story.js, adding games, tuning stat caps and ending thresholds so endings stay reachable, validating story graphs, and shipping single-file HTML to Vercel. Triggers on 文字游戏, 剧情游戏, 分支剧情, 多结局, 文字养成, 话本, huaben.
metadata:
  version: "1.0.0"
  date: "2026-11-21"
---

# 文字剧情游戏开发

用 huaben 引擎做中文分支剧情游戏。引擎零依赖、纯前端、可打包成单文件发布。

**项目位置**：`/Users/eeexu/Developer/huaben`（在线版 https://huaben.vercel.app）

开始时先在项目根目录确认结构：

```bash
cd /Users/eeexu/Developer/huaben && ls && node tools/validate.mjs
```

如果目录不存在，说明本项目未就位，先向用户确认。

---

## 项目结构与命令

```
engine/            引擎（HTML 外壳 / CSS / JS），一般不动
games/<id>/story.js  一个游戏 = 一个文件夹，剧本只改这里
tools/validate.mjs 剧本校验器
tools/build.mjs    单文件打包器
docs/              格式 / 数值 / 存档 / 部署文档
```

| 命令 | 作用 |
|---|---|
| `./serve.sh <id>` | 起本地服务并打开游戏（**存档必须走 http**） |
| `npm run new -- <id> "名字"` | 从模板新建游戏 |
| `npm run validate` | 校验全部剧本 |
| `npm run build` | 打包到 `dist/<id>.html` 与 `dist/index.html` |
| `npm run check` | 校验 + 打包（发版前必跑） |

---

## 写剧本的硬性规则

完整格式见 `docs/story-format.md`。以下是会导致返工的几条：

1. **每个决策节点必须留一条不带 `require` 的选项**。全锁死 = 玩家卡死，校验器直接报错。
2. **节点正文 120～220 字**。超过 250 字手机上要滚动，节奏散掉。
3. **单节点 2～4 个选项**。超过 6 个决策疲劳。
4. **`stats[].max` 要按真实可达上限设，不是按 100 设**。否则进度条永远只填一小截，玩家以为系统坏了。
5. **条件不满足的选项要显示并置灰 + `hint`**（如 `需 声望 26`），不要隐藏。看见错过什么才能勾起重玩。
6. 正文里不要写 HTML（会被转义）；真需要 `</script` 字面量要写成 `<\/script`，否则单文件打包失败。

---

## 走向图标注（强烈建议写）

引擎会自动生成故事走向图。默认节点是起点、`choices.length > 1` 的决策点、结局；中间只有正文的节点会折叠。给关键节点补短标题，图的可用性会完全不同：

```js
c3_1: {
  mapTitle: '皇贵妃发难',      // 图上短标题
  choices: [
    { text: '……', next: 'c3_2a', mapText: '不欠账', event: '太后青眼' },
  ],
},

c1_6: { mapTitle: '入宫', map: true, ... },   // 非决策点，也想单独成节点
c2_2b: { event: '结识阿箬', ... },            // 关键事件会标在通往它的选项上
```

- `meta.seal`：封面印章；不写默认取标题前两个字
- `mapTitle` / `map: true`：让节点出现在图上
- `event`：节点或选项的关键事件
- `mapText`：选项在图上的短名

**没走过的选项不显示后果**，只显示条件；「剧透」开关才展开。走向图的可读性几乎全靠这些短标题和事件标注，所以别省。

---

## 富状态：物品 / 关系 / 声望 / 境界

长篇需要的不只是数值条：

```js
effect: {
  道心: 2,
  items: { 青梅酒: 1 },
  relations: { 苏晚: 1 },
  rep: { 青溪镇: -1 },
  realm: '引气',
}

require: "item('青梅酒')>=1 && rel('苏晚')>=50 && rep('青溪镇')>=0"
```

- 关系/声望范围 `-100～100`；关系常用累计值，`>=8` 知交、`>=15` 生死；`<=-8` 有隙、`<=-15` 敌意。
- `meta.realm` / `meta.age` / `meta.characters` 控制顶部「境界 · 详情」和人物面板；`characters[].meet` 是「见过」旗标，没见到的人不显示。
- `stats` 里 `bar: false` 只显示数字，适合灵石这种大数。
- 章节连载时，结尾用 `ending: { type: 'chapter', ... }`；它不会进结局图鉴。
- 节点多了，`npm run validate` 的穷举会爆炸，在 `meta` 里加 `pathMode: 'sample', pathSamples: 5000`；校验器会标注「采样」。

---

## 数值与结局阈值：必须"量"而不是"拍"

**这是本项目最容易翻车的地方。** 三类真实事故：

### 事故 A：阈值拍高了，结局够不着

第一版写 `圣宠>=55 && 心计>=55`，但全流程最高只能到 `圣宠 20 / 心计 35`。
结果 432 条路径**全部**只能走兜底结局，三个精心设计的分支等于不存在。

### 事故 B：max 设 100 但只能涨到 40

进度条永远只填 20%，观感像坏了。

### 事故 C：互斥资源陷阱（最隐蔽）

出宫结局要求 `has('玉佩') && 银两>=250`，但剧情里玉佩和银两是**二选一**给的。
数学上永远不可能达成。人眼极难发现，穷举一跑就现形。

### 正确流程

```
写完剧情骨架（数值先随便给）
  → npm run validate
  → 看输出里的「数值 A~B」真实范围
  → 用 B 定 max，用 A~B 区间定结局阈值
  → 再跑一遍，确认每个结局路径数 > 0
  → 微调阈值，重复
```

**一分钟一轮**的循环。

---

## 读校验器输出

```
▶ zhiwei  知微
  ✓ 结构  55 个节点 / 6 个结局
  ✓ 路径  200000+ 条通关路径
  ✓ 状态  400000 个去重状态
  ✓ 结局  凤仪天下(13k)  长乐无极(56k)  雪夜出宫(27k)  双生(36k)  玉碎(18k)  冷宫(66k)
  ✓ 数值  圣宠 2~21  心计 33~60  声望 4~60  银两 40~260
  → 通过
```

| 输出 | 含义 |
|---|---|
| 结局 `xxx(0)` | **该结局永远不可达**，必须修 |
| 数值 `A~B` | 用 B 定 `max` |
| `! 选项永远点不到` | 设计的选项在全部可达状态里都点不亮 |
| `✗ 全部选项都带条件` | 会卡死玩家 |
| `✓ 采样` | 该游戏用了 `pathMode: 'sample'`，数值范围是采样结果，不是穷举 |

> 选项的即时后果不要只写在 `effect` 注释里。用 `result: '...'` 接在下一段正文开头；否则玩家会觉得“选完就跳戏、少看了一段”。

### 选项后果审计

```bash
npm run audit -- renjian
```

它会告诉你 78 个选项里有多少是**真分支**、多少被后续 `require` 读取、多少只有即时结果、多少是**纯加数值**；以及有多少 flag 写进存档但剧情里从来没读过。

规则：每个选项至少要有 **真分支 / 后续读取 / 即时结果** 之一。三个选项都走同一个 `next`，只加一点道心，又没人读那个 flag，它就是假选择。要么让它影响后面，要么删掉。

- 后文回声用 `variants: [{ require:"has('旗标')", text:"..." }]`，追加在正文后。
- 同一节点、不同场景用 `variants: [{ require:"has('会算账')", replace:true, text:"..." }]`，替换主正文。
- 真正的路线分叉用 `choices[].next` 指到不同节点，不要拿 `variants` 硬造。
- 走向图骨架只画 checkpoint（起点/结局/多选项/`mapTitle`），但每个选项会自动生成一张分支卡，显示 `result`、分支场景或 `variants` 回声；右上角可收起。点「剧透」看未走分支。分支节点本身不必加 `mapTitle`。

**发版前必须全绿，不能有 `✗`。**

---

## 存档与发布

**存档纯前端**：`localStorage` + 存档码，无后端。

- 键名 `huaben.save.<gameId>` / `huaben.ends.<gameId>` / `huaben.seen.<gameId>`（走向图探索记录）
- **`file://` 下多数浏览器不存**（Arc/Safari 尤其严格）→ 本地测试必须 `./serve.sh`
- 存储被禁时封面会出红条，「存档码」始终可用
- **完全不防作弊**：存档码是明文 base64，改数值即可跳结局。要防盗必须上后端

详见 `docs/save-system.md`。

发布：两条线路都已配好，`git push` 到 main 自动重建。构建命令 `node tools/build.mjs`，输出 `dist`。

- **主线路** GitHub Pages `https://m505569537.github.io/huaben/` —— 国内可直连，但要求仓库公开
- **备用** Vercel `https://huaben.vercel.app` —— `vercel.app` 国内被墙，需梯子

⚠️ Pages 不支持 `cleanUrls`，站内链接要写 `./<id>.html`，不要写 `/zhiwei`。
⚠️ 仓库公开意味着 `games/` 剧本可被 clone，内容保护见 `docs/deployment.md`。

---

## 排错速查

| 症状 | 原因 / 解法 |
|---|---|
| 刷新后进度没了 | 用 `file://` 打开的。改 `./serve.sh`，或部署到 https |
| 点选项没反应 | `next` 指向不存在的 id，跑校验器 |
| 玩到一半卡死 | 该节点所有选项都带 `require`，加一条兜底 |
| 结局拿不到 | 阈值高于可达上限，或所需标记与数值互斥 |
| 进度条几乎不动 | `stats[].max` 设太大 |
| 打的包双击白屏 | 正文里出现了 `</script`，改写成 `<\/script` |
| Vercel 部署 Blocked | 提交邮箱匹配不到 GitHub 账号，改用 `<id>+<login>@users.noreply.github.com` |
| GitHub Pages 422 | 免费账号不支持私有仓库 Pages，改用 Vercel |
| `curl` 线上返回 000 | 沙箱网络限制，不是站点挂了，用浏览器验证 |

---

## 验收方式

改完必须**在浏览器里实机点一遍**，不要只看代码：

1. 起服务，点开封面 → 开始
2. 走到任一结局，确认结局卡正常
3. **刷新一次**，点「继续上次」，确认正文一致
4. 通关后确认「已解锁结局 N / 4」计数增加
5. 打开「走向图」，确认本局路线高亮、未解锁节点打码、点节点能看详情
6. 结局页确认「本局归因」列出了最后抉择、其它路线和差值

移动端用 390×844 视口验证；360×640 也要能放得下。
