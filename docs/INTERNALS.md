# 内部实现

> **读前必读**
>
> 本文记录本插件依赖的 DSH **未文档化内部契约**。它们不是公开 API，随时可能被上游改动；本文只描述本插件"为什么能工作"，**不构成对上游的推荐用法，也不是可复制的扩展范式**。
>
> 上游改动后插件会「不生效」而不是崩溃：识别不到目标注册就原样放行原生组件，页面照常可用。

## 插件的接入点

`sidebar.workspaces` 是 `kind: 'single'` 槽位，被官方 `@deepseek-ai/dsh-client-ui-workspace` 占据。插件不替换它，而是把该注册的 `component` 字段包一层：

```js
const entry = ctx.slots.entries('sidebar.workspaces').find(isWorkspaceBrowser)
const Original = entry.component
entry.component = function Wrapper(props) {
  const tree = Original({ ...props, useWorkspaces: projectedHook, ...guards })
  return React.createElement('div', { style: { display: 'contents' } }, tree)
}
```

`isWorkspaceBrowser` 是形状检查（函数名 `WorkspaceBrowser`，或源码里同时出现 `storedWorkspaces` / `useWorkspaces` / `useSessionStatus`），识别失败就什么都不做。槽位变化时通过 `ctx.slots.subscribe('sidebar.workspaces', …)` 重新尝试，卸载时把原组件还回去。

## 投影

原生 `WorkspaceBrowser` 从 `useWorkspaces(state => state.items)` 派生分组，所以只要换掉这个 hook 返回值即可：

```js
// 1) 排序：按组内最新活动重排 items
const ordered = sortWorkspaceItems(items, sessions.byId, archivedSet)

// 2) 「活动会话」：在最前面插入一个合成 Workspace 实体
const active = { workspaceId: WORKING_ID, title: '活动会话 · N', sessionIds: members }
const projected = [active, ...ordered]
```

投影快照按原生快照缓存，否则 `useSyncExternalStore` 每次都会看到新值：

```js
const useWorkspaces = useMemo(() => {
  let previousState
  let projected
  return (selector) => props.useWorkspaces((state) => {
    if (state !== previousState) {
      previousState = state
      projected = state.items === realItems ? { ...state, items: projectedItems } : state
    }
    return selector(projected)
  })
}, [projectedItems, realItems, props.useWorkspaces])
```

合成实体只有 `workspaceId / title / sessionIds / createdAt / updatedAt` 五个字段有意义：

- `path` 留 `undefined`——原生行只有在知道目录时才提供工作区右键菜单，虚拟分组本来就没有目录；DSH 0.4 的「编辑工作区…」同样要求 `path`，所以也不会出现在虚拟分组上；
- `createdAt` 填组内最早一次活动，悬停卡片会拿它显示"创建于…"。

## 守卫

对合成 id 的宿主动作一律 no-op，避免把不存在的 workspaceId 送给 Host：

| 宿主动作 | 处理 |
|---|---|
| `deleteWorkspace` | 合成 id 直接 resolve |
| `insertWorkspaceBefore` | 合成 id 不写；排序开启时整体不写（避免产生看不见的持久重排）；排序关闭时把落点映射成真实工作区的第一个 |
| `startSession` | 合成 id 回落到默认工作区 |
| `useWorkspaceAccess` | 合成 id 一律 `false`：原生行据此不渲染「+」、拖拽手柄与「编辑工作区…」的 `workspace/rename` 操作 |
| `setSessionOrder` / `pinSessionOrder` / `syncSessionOrders` | 过滤合成 id，避免写进持久排序、避免把全局「排序方式」切成手动 |

唯一的例外是展开状态：`retainAccountKeys` **必须**保留合成 id，否则自动展开会陷入「写入 → 被裁剪 → 再写入」的循环。代价是视图持久化里多一个 `groupExpansion.__dsh_working_set__` 布尔值。

DSH 0.4 删除了 `WorkspaceBrowserInjected.renameWorkspace`，工作区重命名改由「编辑工作区…」对话框完成；因此插件不再注入或保存这个已不存在的 prop。虚拟分组没有 `path`，原生 `WorkspaceBrowser` 不会为它渲染工作区菜单，`useWorkspaceAccess` 对合成 id 的 `false` 则作为第二道门禁。

```js
useWorkspaceAccess: (workspaceId, action) =>
  workspaceId === WORKING_ID ? false : props.useWorkspaceAccess(workspaceId, action)
```

## 行的外观

原生行结构：

```html
div[data-row-key="workspace:<id>"][aria-expanded] > span.folder > svg
                                                  > span.chevron > svg
                                                  > span.projectText > span.title
                                                  > span.rowActions
```

据此换图标、加粗，都不需要 fork 行组件：

```css
/* 图钉：隐藏原生文件夹 svg，用 mask 画自己的图标 */
[data-dsh-workspace-priority] [data-row-key="workspace:__dsh_working_set__"] > span:first-of-type > svg{display:none}
[data-dsh-workspace-priority] [data-row-key="workspace:__dsh_working_set__"] > span:first-of-type::before{
  content:"";width:16px;height:16px;background-color:currentColor;
  mask-image:var(--dwbs-pin-closed);mask-position:center;mask-size:16px 16px;
}
[data-dsh-workspace-priority] [data-row-key="workspace:__dsh_working_set__"][aria-expanded="true"] > span:first-of-type::before{
  mask-image:var(--dwbs-pin-open);   /* 展开态：实心图钉 */
}

/* 加粗：span:nth-of-type(3) 是承载标题的那一格 */
[data-dsh-workspace-priority] [data-row-key="workspace:__dsh_working_set__"] > span:nth-of-type(3) > span:first-child{font-weight:600}
```

折叠/展开两个图钉是同一段 path，分别 `fill:none;stroke` 与 `fill:black`；`aria-expanded` 由宿主行提供，所以手动折叠、搜索展开、首次自动展开都自动跟随。

## 其余约束

- `props.useStore / useSessions / useSessionStatus / useWorkspaces` 在注册时固定；缺任何一项就原样渲染原生组件（hook 顺序不能变）。
- 时间窗要自己走秒表（30 秒 tick）：「窗口滑出」不产生任何快照变化。
- 只在 `groupBy === 'workspace'` 注入虚拟分组，树视图不注入。
- 不 import 任何 Harness Client 包（开关控件用 `appearance: none` 自绘）。
- `dsh.client.immediately: true`：让工厂在模块引导阶段就注册，缩小「侧栏先渲染、包裹层后装」的时间窗。
- 换图标、加粗、「+」抑制都依赖上面的 DOM 结构；上游改结构时这些效果会静默失效，行本身照常可用。
