# Changelog

按「包名 + 行为」记录。所有版本都保持 `localStorage` 键向后兼容，改名不丢配置。

## 0.4.0 — 包名 `dsh-workspace-priority`

- 包名从 `dsh-workspace-highlight` 改为 `dsh-workspace-priority`；显示名保持「工作区排序」。
- 「活动会话」成员判定改为「状态优先 + 两个时间信号取较晚者」：
  - 运行观测（`localStorage["dsh.workspace-priority.ran.v1"]`，按最大窗口修剪，每分钟最多写一次）；
  - 会话最后一条**用户提示**（宿主 `updatedAt = max(createdAt, lastPromptAt)`）。
  点开、翻看、改标题都不计入活动。
- 取消「当前打开的会话不计入」：当前会话与其他会话同等计入（代价是所属工作区分组的「当前」高亮会让位给活动会话分组）。
- 设置键迁移链：`dsh.workspace-priority.*` → `dsh.workspace-highlight.*` → `dsh.workspace-autosort.*` → `dsh.workbench-sidebar.*`。

## 0.3.0 — 包名 `dsh-workspace-highlight`

- 包名从 `dsh-workspace-autosort` 改为 `dsh-workspace-highlight`（该名字因与 highlight 词族里的侧栏插件过于接近而被替换，未发布）。
- 「工作中」分组改名为「**活动会话**」，标题加粗（600）。
- 分组图钉图标：折叠描边、展开实心（同一 path 的两种填充）。
- 去掉「活动会话」分组头的「新建会话」按钮与拖拽手柄：对虚拟 id 的 `useWorkspaceAccess` 一律返回 `false`。
- 设置页改为原生同款胶囊开关；标题 `<h2>`；修正最后一行缺下边框；数字输入改为 blur / Enter 提交，不再逐键夹取。
- 新增「插件页标签」入口，与「设置」左列导航指向同一页面。

## 0.2.0 — 包名 `dsh-workspace-autosort`

- 包名从 `dsh-workbench-sidebar` 改为 `dsh-workspace-autosort`。
- 修掉一轮 UI/UX 评审发现的问题：合成分组的创建时间改为组内最早活动（此前悬停卡片显示 1970）；`setSessionOrder` / `pinSessionOrder` / `syncSessionOrders` 过滤虚拟 id；自动展开不再与 `retainAccountKeys` 打架。

## 0.1.0 — 包名 `dsh-workbench-sidebar`

- 首版：工作区分组按最近活动排序；跨工作区的虚拟分组（当时叫「工作中」）。
- 只做浏览器侧投影：`sidebar.workspaces` 注册组件包一层，重排 `items` + 插入一个合成 Workspace，不动宿主状态。
