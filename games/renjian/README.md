# 人间问道

## 人物与收束

- `CAST.md`：人物单一真相（名字/身份/关系键/初见 flag）。
- `ENDINGS.md`：结局条件、关系预算、章节预算、物品回收。

## 源文件与生成

`story.js` 是生成文件，**不要手改**。正文的源文件是：

- `PROLOGUE-DRAFT.md`
- `CHAPTER-01-DRAFT.md`
- `CHAPTER-02-DRAFT.md`
- `CHAPTER-03-DRAFT.md`
- `CHAPTER-04-DRAFT.md`
- `CHAPTER-05-DRAFT.md`
- `CHAPTER-06-DRAFT.md`
- `CHAPTER-07-DRAFT.md`
- `CHAPTER-08-DRAFT.md`
- `CHAPTER-09-DRAFT.md`
- `CHAPTER-10-DRAFT.md`
- CHAPTER-13-DRAFT.md
- CHAPTER-12-DRAFT.md
- CHAPTER-11-DRAFT.md

改完 Markdown 后，在仓库根目录运行：

```bash
npm run gen:renjian
```

生成器：`tools/convert-renjian.py`。  
新增第三章时，把 `CHAPTER-03-DRAFT.md` 加进生成器的 `files` 列表。

## 校验

```bash
npm run check          # 校验 + 打包
npm run audit -- renjian
```

## 文档

- `DESIGN.md`：全书设定、章节、四个剧情级分叉
- `FORESHADOWING.md`：伏笔/回收台账
- `ROADMAP.md`：已完成、P0/P1/P2 优化计划
