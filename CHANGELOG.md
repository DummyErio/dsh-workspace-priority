# Changelog

## 0.5.0

- 适配 DSH `0.4.0-rc.1`：`WorkspaceBrowser` 的注入接口移除了 `renameWorkspace`（工作区重命名改为需要 `path` 的「编辑工作区…」菜单），虚拟分组本就没有目录和菜单，因此移除对已删除注入项的守卫与引用。
- `engines.dsh` 改为 `^0.4.0-rc.1`。
- 核对 0.4：`sidebar.workspaces` 槽位、`WorkspaceBrowser` 识别、`useWorkspaces` / `useSessions` / `useSessionStatus` / `useStore` 注入、`useWorkspaceAccess` 访问 Hook 与侧栏行 DOM 结构仍兼容；保留 `deleteWorkspace`、`insertWorkspaceBefore`、`startSession` 的合成 id 守卫。
- 测试改用不含 `renameWorkspace` 的 0.4 注入集合，并覆盖虚拟分组的「编辑工作区」访问检查。

## 0.4.0

首个对外版本（git 发布；npm 待发布）。

- **工作区分组按最近活动排序**：按组内真实会话的最后一条用户提示排序，最新的分组浮到最上面；没有可读会话的工作区保持相对顺序沉到末尾。只改浏览器投影，不写宿主持久顺序。
- **「活动会话」虚拟分组**：跨工作区列出正在跑、等你处理、完成未读，以及时间窗内跑过的会话。
  - 成员判定取「观测到的运行时刻」与「最后一条用户提示」中较晚者，点开 / 翻看 / 改标题都不计入活动。
  - 时间窗默认 60 分钟，可配 5–1440；每 30 秒重新评估。
  - 分组由宿主原生组件渲染；分组头是图钉图标（折叠描边 / 展开实心）、标题加粗、没有「新建会话」与拖拽手柄。
- **设置**：两个入口（设置页左列导航「工作区排序」、插件页标签「工作区排序」），三项配置（排序开关、分组开关、时间窗），改动即时生效。
- 设置键迁移链：`dsh.workspace-priority.settings.v1` → `dsh.workspace-highlight.settings.v1` → `dsh.workspace-autosort.settings.v1` → `dsh.workbench-sidebar.settings.v1`，按序回落，改名不丢配置。

## 早期版本（0.1.0 – 0.3.0）

内部迭代阶段，包名调整过数次，均未对外发布。行为与上面 0.4.0 描述一致，差异集中在成员判定口径（是否计入当前会话、是否用最后提示做历史种子）与虚拟分组的外观（图钉、加粗、去掉「+」）。

旧的本地安装升级到 0.4.0 时，设置与窗口配置自动沿用。
