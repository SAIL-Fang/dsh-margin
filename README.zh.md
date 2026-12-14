# dsh-margin

[English](README.md) | 中文

**dsh-margin** 是一款零外部依赖的 DeepSeek Harness（DSH）插件，为 DSH 桌面端与 Web 端提供 **划词胶囊注释与高亮批注**、**最近消息原地编辑改写**、**PPT / Word / PDF / 图片 / 本地 HTML 文档预览可视化批注**、**Codex 风格侧边栏分支对话** 以及 **`⌘ + F` 会话内搜索**。

## 功能演示

### 1. 划词高亮 & 胶囊注释
![划词高亮与胶囊注释](assets/screenshots/01-inline-annotations.png)

### 2. 最近消息原地编辑改写（附图保留 + 回退变动感知 + `/skill` 补全）
![最近消息原地编辑改写](assets/screenshots/02-inline-edit.png)

### 3. 本地 HTML 文档预览可视化批注（元素吸附 + 自由画框）
![HTML 文档预览批注](assets/screenshots/03-html-annotate.png)

### 4. PPT / PDF / Word / 图片多框批注 + 带编号整页合图发送
![PPT 幻灯片画框批注](assets/screenshots/04-ppt-annotate.png)

### 5. Codex 风格侧边栏分支对话
![侧边栏分支对话](assets/screenshots/05-side-chat.png)

### 6. `⌘ + F` / `Ctrl + F` 会话内无损搜索
![会话内搜索](assets/screenshots/06-in-session-search.png)

## 核心功能

1. **Codex 风格侧边栏分支对话**
   - 从当前对话分叉出右侧栏独立对话，底层完整继承父会话上下文（模型直接知晓主对话历史，无需复述）；在 DSH `0.3.0+` 上自动使用原生 `origin: 'side'` 隐藏左侧栏与搜索结果（旧版 DSH 自动优雅降级）。
   - 界面默认隐藏继承历史、呈现极简空背景（右上角可随时切换「显示继承上下文」），并自动清理主会话遗留的排队输入、Todo、Goal 和 Plan 模式，默认注入只读防误改代码提示词。
   - **一键回流与快捷体验**：侧边助手回复下方提供「引用到主对话」快捷按钮（全屏时自动退出全屏）；支持 `⌘ + ⌥ + S`（`Ctrl + Alt + S`）自定义快捷键、`/side` 斜杠命令，以及标签页实时运行/等待状态灯。
   - **阅后即焚草稿纸**：关闭侧边标签或重启桌面端时自动归档清理侧边会话，不留冗余历史。

2. **划词胶囊注释与自动附带发送**
   - 划选对话中任意文本弹出悬浮条（**添加到对话** | **在侧边聊天中提问**），启用时自动屏蔽原生「引用文本」避免冲突（停用插件自动恢复）。
   - 点「添加到对话」原地展开单行圆角评论胶囊（`添加可选评论... [✓]`），原文通过无损 `CSS.highlights` 蓝底高亮并挂上编号小气泡（`1`、`2`…）。
   - 待发送注释汇总在输入框正上方 `[💬 N 条注释 ×]` 胶囊中，悬停/点击可预览、编辑、删除或定位原文；支持空输入框直接按 `Enter` 或点「直接发送 ↑」。
   - 发送后，给大模型提交完整的所选文本、周边上下文、来源和用户评论，而聊天气泡里通过 DSH 原生 `UserText` 自动折叠为清爽的 `[💬 N 条注释]` 小胶囊。
   - 宿主端同时提供 `dsh_side_notes` 工具，供 Agent 主动读取和标记注释状态。

3. **最近一条用户消息原地编辑改写**
   - 悬停最近一条可见用户消息点击 **✏️ 编辑**，原地改写并重发，保持同一个 `sessionId` 不新建重复会话。
   - 重写时，在开头或空格后输入 `/` 可选择当前会话的技能。继续输入名称可筛选，点选或用 `↑` / `↓` 加 `Enter` 插入。可以添加多个；选中不会发送，点 **保存并重发** 或按 `⌘/Ctrl + Enter` 才会发送。
   - 通过符合 DSH V4 规范的 `user/message` `surfaceOp: replace` 冲掉旧轮次上下文，并通过 `llm/stream` 拦截过滤内部标记（对模型完全透明）；若本机装有 `dsh-mem0`，还会同步清理被改写轮次的非置顶记忆（未装 Mem0 时自动跳过）。
   - **回退文件变动感知**：若被改写的这一轮修改/新建过文件或执行过可能改动环境的命令，编辑框会自动提示哪些变动仍保留在硬盘上（绝不私自覆盖文件），并默认勾选「重发时同步告知 AI」，以表里分离的方式把精简变动摘要传给模型，防止 AI 失忆误改。

4. **`⌘ + F` / `Ctrl + F` 会话内搜索**
   - 在主对话或侧边聊天中按 `⌘ + F`（Windows/Linux 为 `Ctrl + F`）唤出悬浮查找栏；按 `Enter` 触发匹配与跳转（支持 `Shift + Enter`、`⌘ + G`、`Aa` 区分大小写、`Esc` 关闭），使用 `CSS.highlights` 无损高亮。

5. **文档预览可视化区域批注（PPT / Word / PDF / 图片 / 本地 HTML）**
   - 在右侧「文档预览」顶部工具栏新增 Codex 同款「**批注**」开关，无需修改 DSH 源码或引入外部依赖。
   - **零模式切换自然手势**：在本地 HTML 中移动悬停自动高亮吸附元素、单击即选中元素，按住鼠标拖动则无缝进入截图风格自由选框（带四周柔和聚焦遮罩、像素宽高显示和四角微调手柄）；按住 `空格键` 可临时操作或滚动页面。
   - 与输入框上方 `[💬 N 条注释 ×]` 待发胶囊无缝合并，自动附带文件路径、页码/坐标、框内文字、HTML DOM 选择器与源码片段，并自动把同页多个选框合成一张带编号蓝框的整页标注图发给 AI（支持底部一键开关）。

## 安装方式

### 方式一：从 npm 安装（推荐）

```sh
dsh plugin add @sail-fang/dsh-margin
```

或在 DSH **插件 → 添加插件** 中输入 `@sail-fang/dsh-margin`。

### 方式二：应用内安装 / CLI 从 GitHub 直接安装（跟随 `main`，免构建）

在 DSH **插件 → 添加插件** 中输入：

```
github:SAIL-Fang/dsh-margin
```

或命令行执行：

```sh
dsh plugin add github:SAIL-Fang/dsh-margin
```

### 方式三：安装指定版本标签（锁定 `v1.3.0`）

```sh
dsh plugin add github:SAIL-Fang/dsh-margin#v1.3.0
```

安装启用后重启一次 DeepSeek Harness 即可加载全部宿主与前端能力。

## 开发与测试

零外部运行依赖：

```sh
npm run build:client
npm test
```

## 发布流程

```sh
npm version patch   # 或 minor / major
git push --follow-tags
```

推送 `v*` 标签会触发 `.github/workflows/publish.yml`，带 provenance 发布到 npm。
工作流需要一个仓库密钥 `NPM_TOKEN`：为 `@sail-fang/dsh-margin` 生成 granular access token，
权限选 read/write，并勾选 **bypass 2FA**：
<https://github.com/SAIL-Fang/dsh-margin/settings/secrets/actions>

也可以在本机手动发布：`npm test` 后执行 `npm publish --access public`。

## 开源协议

[MIT](LICENSE)
