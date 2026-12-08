# dsh-workspace-priority

DeepSeek Harness 侧栏插件：**工作区分组按最近活动排序**，外加一个跨工作区的 **「活动会话」虚拟分组**。

| 事实 | 值 |
|---|---|
| 显示名 | 工作区排序 / Workspace ordering |
| 包名 = 浏览器模块 id | `dsh-workspace-priority` |
| 版本 | 0.4.0 |
| 兼容 | DSH `>=0.2.2-0 <0.3.0`（开发于 0.2.2-rc.5） |
| 运行面 | 纯浏览器侧（Host 半边是空实现，不发请求、不写宿主状态） |
| 测试 | 31 条，`node --test test/` |

## 它解决什么

原生侧栏的「排序方式 → 最近更新」只排**工作区内部**的会话；工作区分组本身永远按宿主持久的注册顺序（拖拽顺序）渲染，所以刚干完活的工程可能仍排在很下面。

第二个缺口是「我现在在等谁」：原生没有任何「最近有东西在跑」的聚合入口，只能逐个工作区翻。

## 功能一：工作区按最近活动排序

- 每个分组取组内真实会话（排除「新会话」占位与子智能体行）**最后一条用户提示时间**，最新的分组浮到最上面。
- 没有任何可读会话的工作区不乱跳：保持相互之间的原始顺序沉到末尾。
- 已归档会话不参与判定。
- 只改浏览器里的投影：**不写宿主持久顺序**、不移动会话、不发额外请求。关掉开关立刻回到原生顺序。

> 口径说明：宿主给的 `updatedAt` 就是 `max(createdAt, lastPromptAt)`——最后一条用户提示的时间，不是"最后写入"，也不受点开/翻看影响。

## 功能二：「活动会话」虚拟分组

侧栏工作区列表最上方多一个分组，成员按下面的规则收：

| 条件 | 说明 |
|---|---|
| 正在跑 | 自身回合在跑，或有子智能体还在跑 |
| 等你处理 | 有待确认的审批、待回答的提问 |
| 完成未读 | 后台跑完、你还没打开过 |
| 时间窗内跑过 | 「最后一次观测到运行」或「最后一条用户提示」取较晚者，落在 N 分钟内（默认 60，可配 5–1440） |

前三条是**状态优先**：无论多久以前发生的，只要还在等你就一直留在里面；第四条是**时间窗兜底**，让刚跑完的会话不会因为「已经读完」立刻消失。

**两个信号，点击都不动它们**：

| 信号 | 来源 | 刷新后 | 点击会变吗 |
|---|---|---|---|
| 运行观测 | 渲染时读 `running`，写 `localStorage["dsh.workspace-priority.ran.v1"]`（按最大窗口修剪，每分钟最多写一次） | 保留 | 不会 |
| 最后用户提示 | 会话摘要 `updatedAt` | 保留 | 不会 |

第二条是**历史种子**：插件没在运行的时段里发生的运行无法回补，但会话的最后一条用户提示仍把它留在窗口内——所以刷新页面不会把分组清空。

「时间窗」每 30 秒重新评估一次；分组关闭时定时器一并停掉。

### 组内顺序

**成员判定**是状态优先、时间窗兜底；**组内行顺序**跟侧栏「排序方式」走（默认最近更新）。正在跑 / 等处理 / 完成未读的行由宿主的 `requiredWatermark` 保证始终展开可见，位置仍按时间。

### 它是原生渲染的

会话行、状态点、置顶按钮、归档、悬停卡片、溢出「展开其余 N 个」全部是宿主自己的组件，不是插件画的仿制品。会话同时仍留在各自的工作区分组里（重复展示，虚拟视图的固有形态）。

分组头是**虚拟分组**的样子：

| 特征 | 做法 |
|---|---|
| 图钉图标（折叠描边 / 展开实心） | CSS `mask-image` + `currentColor`，同一段 path，跟随主题与选中色 |
| 标题加粗（600） | 压到原生行里承载标题的那一格 |
| 没有「新建会话」按钮 | 对虚拟 id 的 `useWorkspaceAccess` 返回 `false`，顺带没有拖拽手柄 |
| 没有重命名 / 删除 / 右键菜单 | 虚拟分组没有目录，相关宿主动作拦成 no-op |

## 设置

两个入口，同一个页面：

1. **设置 → 工作区排序**（设置页左列导航里的一行）
2. **设置 → 插件 → 工作区排序**（插件页标签）

| 设置项 | 默认 | 作用 |
|---|---|---|
| 工作区按最近活动排序 | 开 | 关掉即恢复宿主的持久顺序 |
| 显示「活动会话」分组 | 开 | 关掉即只剩排序 |
| 时间窗（分钟） | 60 | 5–1440，步进 5；输入框在 blur / Enter 提交 |

设置存在浏览器本地，切换即时生效、无需刷新：

```
dsh.workspace-priority.settings.v1      ← 当前
dsh.workspace-highlight.settings.v1     ← 0.3
dsh.workspace-autosort.settings.v1      ← 0.2
dsh.workbench-sidebar.settings.v1       ← 0.1
```

读取按上表顺序回落，改名不丢配置。

## 已知边界

- 「活动会话」分组只在**「按工作区」**分组视图出现；切到「工作区树」或单列表时自动隐藏（虚拟分组会干扰树视图的嵌套层级）。
- 排序开启时，**拖拽工作区不会写入宿主持久顺序**——投影会让这次拖拽看起来无效。想手动排列，先关掉「工作区按最近活动排序」。
- **当前打开的会话也计入**成员。宿主按「第一个包含该会话的分组」判定当前高亮，因此它所属的工作区分组会把「当前」高亮让给「活动会话」分组。这是把成员列全的代价。
- **插件没运行的时段无法回补（运行观测）**：这段时间的运行没有观测者；但最后用户提示仍会把会话留在窗口内，所以只有「提示也在窗口外、期间又跑过」的会话会漏。
- **滑出时间窗就是整行移出**，没有原生淡出：这一行不属于任何工作区，宿主的行动画拿不到它的坐标。会话本身不消失，它还在所属工作区分组里。
- **成员为 0 时整个分组隐藏**（不留空标题）。
- 已归档会话不进「活动会话」，归档行点开只会提示不可打开。
- 在「活动会话」里拖动会话行、钉会话都不会改写持久排序、也不会把全局「排序方式」切成手动：这些写入口按虚拟 id 过滤。唯一的例外是展开状态——`retainAccountKeys` 必须保留虚拟 id，否则自动展开会陷入「写入 → 被裁剪 → 再写入」的循环；代价是 `dsh.workspace.view.v5` 里多一个 `groupExpansion.__dsh_working_set__` 布尔值。
- 图钉、加粗、「+」的抑制都依赖宿主行结构（`data-row-key`、`span.folder`、`aria-expanded`、`useWorkspaceAccess`）。宿主改结构时这些效果会静默失效，行本身照常可用。
- 与其它接管 `sidebar.workspaces` 的侧栏插件（`dsh-sidebar-view`、`dsh-session-view`、`dsh-ws-recency`、`dsh-workspace-auto-sort` 等）叠加会形成包裹链，行为不可预期；同时只用一个。

## 安装

尚未发布到 npm。三种装法：

```sh
# 1) 本地目录（开发/自用）
dsh plugin --profile web add /absolute/path/to/dsh-workspace-priority
# 或 Plugins 页 → Add plugin → 选这个目录

# 2) git 仓库
dsh plugin --profile web add github:DummyErio/dsh-workspace-priority

# 3) 打完包再装
npm pack && dsh plugin --profile web add ./dsh-workspace-priority-0.4.0.tgz
```

装完**刷新页面**即可：Host 半边是空实现，不需要重启。桌面端把 `web` 换成 `desktop`。

## 工作原理

`sidebar.workspaces` 是 `kind: 'single'` 槽位，被官方 `@deepseek-ai/dsh-client-ui-workspace` 占据。插件**不替换**它，而是把该注册的 `component` 包一层，投影它读到的快照：

```js
const entry = ctx.slots.entries('sidebar.workspaces').find(isWorkspaceBrowser)
const Original = entry.component
entry.component = function Wrapper(props) {
  const tree = Original({ ...props, useWorkspaces: projectedHook, ...guards })
  return React.createElement('div', { style: { display: 'contents' } }, tree)
}
```

投影只做两件事：

```js
// 1) 排序：重排 items
const ordered = sortWorkspaceItems(items, sessions.byId, archivedSet)

// 2) 「活动会话」：在最前面插入一个合成 Workspace 实体
const active = { workspaceId: WORKING_ID, title: '活动会话 · N', sessionIds: members }
const projected = [active, ...ordered]
```

原生 `WorkspaceBrowser` 读 `useWorkspaces(state => state.items)`，因此拿到的分组已经排好序、且多一个虚拟分组；其余渲染全部走宿主组件。

### 守卫

对虚拟 id 的宿主动作（重命名 / 删除 / 在分组里新建会话）拦成 no-op 或回落到默认工作区，不会把不存在的 workspaceId 送给 Host。`insertWorkspaceBefore` 在排序开启时整体不写（避免看不见的持久重排）；排序关闭时，把工作区拖到「活动会话」之上会落在真实工作区的最前面。

store 侧 `setSessionOrder` / `pinSessionOrder` / `syncSessionOrders` 过滤虚拟 id。

### 图钉、加粗、没有「+」

```js
// 「+」与拖拽手柄都由这个访问函数门控
useWorkspaceAccess: (workspaceId, action) =>
  workspaceId === WORKING_ID ? false : props.useWorkspaceAccess(workspaceId, action)
```

```css
/* 原生行结构：div[data-row-key="workspace:<id>"][aria-expanded] > span.folder > svg */
[data-dsh-workspace-priority] [data-row-key="workspace:__dsh_working_set__"] > span:first-of-type > svg{display:none}
[data-dsh-workspace-priority] [data-row-key="workspace:__dsh_working_set__"] > span:first-of-type::before{
  content:"";width:16px;height:16px;background-color:currentColor;
  mask-image:var(--dwbs-pin-closed);mask-position:center;mask-size:16px 16px;
}
[data-dsh-workspace-priority] [data-row-key="workspace:__dsh_working_set__"][aria-expanded="true"] > span:first-of-type::before{
  mask-image:var(--dwbs-pin-open);   /* 展开态：实心图钉 */
}
```

折叠/展开两个图钉是同一段 path，分别 `fill:none;stroke` 与 `fill:black`；`aria-expanded` 由宿主行提供，所以手动折叠、搜索展开、首次自动展开都自动跟随。

## 开发与测试

```sh
node --test test/        # 31 条：纯逻辑 + apply() 集成
node --check client.js   # 浏览器 bundle 语法
npm pack --dry-run       # 看会发布哪些文件
```

`client.js` 手写、无构建步骤：按 `window.__ModuleLoader__.load({ id, factory })` 注册懒工厂，`id` 必须等于包名。纯逻辑挂在 `exports.__test` 上供单测调用。

覆盖范围：

- `test/logic.test.mjs` —— 排序稳定性与空工作区下沉；成员判定（状态优先 / 窗口边界 / 归档与占位排除 / 子代理在跑 / 当前会话计入 / 点击不计入 / 历史种子）；运行记录的序列化、修剪、每分钟节流；设置归一化与输入草稿。
- `test/apply.test.mjs` —— `apply()` 在两个设置槽位注册同一页面；包裹原生组件并投影出虚拟分组；守卫（`useWorkspaceAccess`、`sessionOrder`、`pin`、`sync`、`insertBefore`）；图钉与加粗的选择器；三次改名后的设置键迁移。

### 关键约束

- `props.useStore / useSessions / useSessionStatus / useWorkspaces` 在注册时固定；缺任何一项就原样渲染原生组件（hook 顺序不能变）。
- 投影快照必须按原生快照缓存（`state !== previousState`），否则 `useSyncExternalStore` 每次都会看到新值。
- 时间窗要自己走秒表（30 秒 tick）：「窗口滑出」不产生任何快照变化。
- 只在 `groupBy === 'workspace'` 注入虚拟分组，树视图不注入。
- 不 import 任何 Harness Client 包（开关控件用 `appearance: none` 自绘）。
- `dsh.client.immediately: true`：让工厂在模块引导阶段就注册，缩小「侧栏先渲染、包裹层后装」的时间窗。

## 兼容性

针对 DSH `0.2.2-rc.5` 开发。依赖两个未文档化的内部契约：`StoredEntry.component` 可替换，以及 `WorkspaceBrowser` 从 `useWorkspaces` 的 `items` 派生分组。上游改动时插件会「不生效」而不是崩溃。

## 命名与版本

包名改过三次，行为与设置键的迁移记录见 [CHANGELOG.md](CHANGELOG.md)。

## License

[MIT](LICENSE)
