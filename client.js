window.__ModuleLoader__.load({
	id: "dsh-workspace-priority",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

		const React = require("react");

		const NS = "workspace-priority";
		const SETTINGS_KEY = "dsh.workspace-priority.settings.v1";
		/** Pre-rename settings keys, read in order so an upgrade keeps the operator's window and switches. */
		const LEGACY_SETTINGS_KEYS = [
			"dsh.workspace-highlight.settings.v1",
			"dsh.workspace-autosort.settings.v1",
			"dsh.workbench-sidebar.settings.v1"
		];
		/**
		 * Synthetic Workspace identity of the working set. It never reaches the
		 * Host: the wrapper guards every Workspace action and store write for this
		 * id, and filters it out of the persisted view account.
		 */
		const WORKING_ID = "__dsh_working_set__";
		/** Re-evaluate the activity window even while nothing else changes. */
		const TICK_MS = 30000;
		const STYLE_ID = "dsh-workspace-priority/styles";
		const MINUTE_MS = 60000;
		const DEFAULT_SETTINGS = Object.freeze({ sortWorkspaces: true, workingGroup: true, windowMinutes: 60 });
		/** Last observed moment each Session was running, so "recently active" survives a reload. */
		const RAN_KEY = "dsh.workspace-priority.ran.v1";
		const MIN_WINDOW_MINUTES = 5;
		const MAX_WINDOW_MINUTES = 1440;
		/** Shared empty lookup, so a missing archive set allocates nothing per call. */
		const EMPTY_SET = new Set();
		const EMPTY_MAP = new Map();

		const zh = {
			"group.title": "活动会话 · {count}",
			"settings.nav": "工作区排序",
			"settings.tab": "工作区排序",
			"settings.title": "工作区排序",
			"settings.description":
				"工作区分组按最近的会话活动排序，并额外提供一个跨工作区的「活动会话」分组。改动即时生效，无需刷新。",
			"settings.sortWorkspaces.title": "工作区按最近活动排序",
			"settings.sortWorkspaces.description":
				"有新对话的工作区自动浮到侧栏最上面；没有已加载会话的工作区保持相对顺序沉到末尾。开启时会画出拖拽插入线但不会保存——需要手动排列请先关掉这一项。",
			"settings.workingGroup.title": "显示「活动会话」分组",
			"settings.workingGroup.description":
				"在侧栏工作区列表最上方加一个虚拟分组，跨工作区列出正在运行、等待你处理、完成未读，以及时间窗内跑过的会话。点开或翻看不计入「活动」：判定只看运行观测与最后一条用户提示，点击两者都不动。会话仍保留在各自工作区分组里；当前打开的会话同样计入，因此所属工作区分组的「当前」高亮会让位给这个分组。",
			"settings.window.title": "时间窗（分钟）",
			"settings.window.description":
				"时间窗内的会话也会进入「活动会话」，范围 " +
				MIN_WINDOW_MINUTES +
				"–" +
				MAX_WINDOW_MINUTES +
				" 分钟。判据是「最后一次观测到运行」或「最后一次用户提示」，取较晚者，30 秒刷新一次；滑出窗口即从分组移出。运行记录存在浏览器本地，刷新页面不丢。",
			"settings.note":
				"分组内的行顺序跟侧栏「排序方式」走（默认最近更新）；正在跑、等处理、完成未读的行由宿主的水位机制保证始终展开可见。「活动会话」只在「按工作区」视图出现，成员为 0 时整个分组隐藏。插件没有运行的时段里发生的运行无法回补，但最后一条用户提示仍会把会话留在窗口内。",
			"common.on": "开",
			"common.off": "关"
		};
		const en = {
			"group.title": "Active sessions · {count}",
			"settings.nav": "Workspace ordering",
			"settings.tab": "Workspace ordering",
			"settings.title": "Workspace ordering",
			"settings.description":
				"Order Workspace groups by their latest conversation, and add one cross-Workspace “Active sessions” group above them. Changes apply immediately; no reload needed.",
			"settings.sortWorkspaces.title": "Order Workspaces by last activity",
			"settings.sortWorkspaces.description":
				"A Workspace with a newer conversation rises to the top; Workspaces without a loaded conversation keep their relative order at the end. While this is on the drag insertion line still paints but nothing is saved — turn it off to arrange folders by hand.",
			"settings.workingGroup.title": "Show the Active sessions group",
			"settings.workingGroup.description":
				"Adds a virtual “Active sessions” group at the top of the sidebar listing running, waiting-on-you, finished-unread, and Sessions that ran inside the window. Opening or reading a Session does not count: membership reads observed runs and the last user prompt, and a click moves neither. Each Session still stays in its own Workspace group; the Session you have open is included too, so its Workspace group yields the current highlight to this one.",
			"settings.window.title": "Activity window (minutes)",
			"settings.window.description":
				"Sessions active within this window also enter Active sessions. Allowed range " +
				MIN_WINDOW_MINUTES +
				"–" +
				MAX_WINDOW_MINUTES +
				" minutes, measured from the later of the last observed run and the last user prompt, refreshed every 30 seconds; a Session leaves the group as soon as it ages out. The run log lives in this browser, so a reload keeps it.",
			"settings.note":
				"Rows inside the group follow the sidebar's Order by (last updated by default); running, waiting and unread rows stay expanded through the host's own watermark. Active sessions appears in Workspace grouping only, and the whole group hides when it has no members. Runs that happen while the plugin is not loaded cannot be recovered, but the last user prompt still keeps a Session inside the window.",
			"common.on": "On",
			"common.off": "Off"
		};

		/* ------------------------------------------------------------------ *
		 * Pure logic — everything below is exported through __test.
		 * ------------------------------------------------------------------ */

		/**
		 * Whether a value behaves like a Set (cross-realm safe lookup check).
		 *
		 * @param value - candidate archive lookup.
		 * @returns whether it exposes `has`.
		 */
		function hasLookup(value) {
			return value !== void 0 && value !== null && typeof value.has === "function";
		}

		/**
		 * Whether a Session summary is a real conversation row: provisional blank
		 * Sessions are the "New Session" placeholder and subagent children are
		 * hidden rows, so neither decides grouping or membership.
		 *
		 * @param summary - one Session summary from the list snapshot.
		 * @returns whether it is a real conversation.
		 */
		function isRealSession(summary) {
			return summary !== void 0 && summary !== null && summary.blank !== true && summary.origin !== "subagent";
		}

		/**
		 * Last activity instant of one Session summary.
		 *
		 * @param summary - one Session summary.
		 * @returns epoch milliseconds, or -1 when the snapshot carries none.
		 */
		function sessionUpdatedAt(summary) {
			const value = summary === void 0 || summary === null ? void 0 : summary.updatedAt;
			return typeof value === "number" && Number.isFinite(value) ? value : -1;
		}

		/**
		 * Latest real conversation time inside one Workspace.
		 *
		 * @param workspace - Workspace entity carrying member Session ids.
		 * @param byId - current Session summaries by id.
		 * @param archived - archived Session ids to ignore.
		 * @returns epoch milliseconds, or -1 when no member has a usable summary.
		 */
		function latestActivityAt(workspace, byId, archived) {
			let latest = -1;
			const sessionIds = workspace === void 0 || workspace === null ? void 0 : workspace.sessionIds;
			if (!Array.isArray(sessionIds) || byId === void 0 || byId === null) return latest;
			const skip = hasLookup(archived) ? archived : EMPTY_SET;
			for (const sessionId of sessionIds) {
				if (skip.has(sessionId)) continue;
				const summary = byId[sessionId];
				if (!isRealSession(summary)) continue;
				const updatedAt = sessionUpdatedAt(summary);
				if (updatedAt > latest) latest = updatedAt;
			}
			return latest;
		}

		/**
		 * Order Workspace groups newest activity first.
		 *
		 * Workspaces without a loaded conversation fall to the end in their
		 * original relative order, so the projection is deterministic. The input
		 * array is never mutated and an unchanged order keeps the same identity,
		 * which is what lets the projected snapshot stay referentially stable.
		 *
		 * @param items - Workspace entities in Host order.
		 * @param byId - current Session summaries by id.
		 * @param archived - archived Session ids to ignore.
		 * @returns the display order, or the input array when nothing moves.
		 */
		function sortWorkspaceItems(items, byId, archived) {
			if (!Array.isArray(items) || items.length < 2) return items;
			const skip = hasLookup(archived) ? archived : EMPTY_SET;
			const ranked = items.map((workspace, index) => ({
				workspace,
				index,
				latest: latestActivityAt(workspace, byId, skip)
			}));
			ranked.sort((left, right) => {
				const leftEmpty = left.latest < 0;
				const rightEmpty = right.latest < 0;
				if (leftEmpty !== rightEmpty) return leftEmpty ? 1 : -1;
				if (left.latest !== right.latest) return right.latest - left.latest;
				return left.index - right.index;
			});
			let moved = false;
			for (let index = 0; index < ranked.length; index += 1) {
				if (ranked[index].index !== index) {
					moved = true;
					break;
				}
			}
			return moved ? ranked.map((row) => row.workspace) : items;
		}

		/**
		 * Read one Session's UI status out of the status snapshot.
		 *
		 * @param statuses - status snapshot (a Map-like or absent).
		 * @param sessionId - Session identity.
		 * @returns the status record, or undefined.
		 */
		function statusOf(statuses, sessionId) {
			return statuses !== void 0 && statuses !== null && typeof statuses.get === "function"
				? statuses.get(sessionId)
				: void 0;
		}

		/**
		 * Whether one Session wants attention right now: a running turn, a
		 * pending interaction, or a completion the operator has not opened yet.
		 *
		 * @param sessionId - Session identity.
		 * @param byId - current Session summaries by id.
		 * @param statuses - status snapshot.
		 * @returns whether the Session is engaged.
		 */
		function isEngaged(sessionId, byId, statuses) {
			const status = statusOf(statuses, sessionId);
			const summary = byId[sessionId];
			const running = status !== void 0 && status.running !== void 0 ? status.running : summary?.running;
			if (running === true) return true;
			if (status !== void 0 && status.pendingInteraction !== void 0 && status.pendingInteraction !== null) return true;
			if (status !== void 0 && status.completionUnread === true) return true;
			return false;
		}

		/**
		 * Whether one Session has a running subagent child. A parent whose child
		 * still works is part of the working set even when its own turn is idle.
		 *
		 * @param sessionId - Session identity.
		 * @param sessions - full Session list snapshot.
		 * @param byId - current Session summaries by id.
		 * @param statuses - status snapshot.
		 * @returns whether a child is running.
		 */
		function hasRunningChild(sessionId, sessions, byId, statuses) {
			const children = sessions?.projectionsBySession?.[sessionId]?.values?.subagentCatalog;
			if (!Array.isArray(children) || children.length === 0) return false;
			for (const child of children) {
				const childId = child === void 0 || child === null ? void 0 : child.id;
				if (childId === void 0) continue;
				const status = statusOf(statuses, childId);
				const running = status !== void 0 && status.running !== void 0 ? status.running : byId[childId]?.running;
				if (running === true) return true;
			}
			return false;
		}

		/**
		 * Members of the working set: every engaged Session (a running turn,
		 * waiting-on-you interaction, unread completion, or a running subagent
		 * child) plus every real conversation active inside the window. Blank
		 * placeholders, subagent children, archived Sessions and the Session the
		 * main view currently shows are excluded — the last one so the owning
		 * Workspace group keeps the active highlight, since the browser resolves a
		 * Session's group by the first Workspace that lists it.
		 *
		 * Membership is state-first and window-second; the row ORDER inside the
		 * group is the sidebar's own Order by, so this returns newest activity
		 * first and lets the host project it.
		 *
		 * @param input - list snapshots, archive set, exclude set, clock, and window minutes.
		 * @returns Session ids ordered by activity, newest first.
		 */
		function collectWorkingMembers(input) {
			const sessions = input?.sessions;
			const byId = sessions?.byId ?? {};
			const statuses = input?.statuses;
			const archived = new Set(input?.archivedSessionIds ?? []);
			const ranAt = hasLookup(input?.ranAt) ? input.ranAt : EMPTY_MAP;
			const now = typeof input?.now === "number" && Number.isFinite(input.now) ? input.now : Date.now();
			const minutes =
				typeof input?.windowMinutes === "number" && Number.isFinite(input.windowMinutes)
					? Math.min(MAX_WINDOW_MINUTES, Math.max(MIN_WINDOW_MINUTES, input.windowMinutes))
					: DEFAULT_SETTINGS.windowMinutes;
			const windowMs = minutes * MINUTE_MS;
			const members = [];
			for (const sessionId of Object.keys(byId)) {
				const summary = byId[sessionId];
				if (!isRealSession(summary)) continue;
				if (archived.has(sessionId)) continue;
				const updatedAt = sessionUpdatedAt(summary);
				const engaged =
					isEngaged(sessionId, byId, statuses) || hasRunningChild(sessionId, sessions, byId, statuses);
				const ranAt_ = ranAt.get(sessionId);
				/* The stamp uses this same clock, so the boundary needs no skew allowance. */
				const ranRecently = typeof ranAt_ === "number" && ranAt_ >= now - windowMs;
				/* Durable seed: updatedAt is the last user prompt, which a click never moves. */
				const promptedRecently = updatedAt > 0 && updatedAt >= now - windowMs;
				if (!engaged && !ranRecently && !promptedRecently) continue;
				members.push({ id: sessionId, updatedAt: typeof ranAt_ === "number" ? ranAt_ : updatedAt });
			}
			members.sort((left, right) => {
				if (left.updatedAt !== right.updatedAt) return right.updatedAt - left.updatedAt;
				return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
			});
			return members.map((member) => member.id);
		}

		/**
		 * Build the synthetic Workspace entity the native browser renders as one
		 * more group. `path` stays undefined on purpose: the shipped row only
		 * offers its Workspace context menu when a directory is known, and the
		 * hover card would otherwise paint an empty path line.
		 *
		 * `createdAt` carries the oldest member activity instead of the epoch, so
		 * the row's hover card reports a real instant.
		 *
		 * @param memberIds - Session ids in display order.
		 * @param title - localized group title.
		 * @param createdAt - epoch milliseconds for the hover card.
		 * @returns a Workspace-shaped object.
		 */
		function buildWorkingWorkspace(memberIds, title, createdAt) {
			const stamp = typeof createdAt === "number" && Number.isFinite(createdAt) && createdAt > 0 ? createdAt : Date.now();
			const iso = new Date(stamp).toISOString();
			return {
				workspaceId: WORKING_ID,
				path: undefined,
				title,
				sessionIds: memberIds,
				createdAt: iso,
				updatedAt: iso
			};
		}

		/**
		 * Read the observed-run store. Anything malformed drops to an empty map:
		 * a bad value must never change which Sessions are listed.
		 *
		 * @param now - current epoch milliseconds.
		 * @param raw - serialized store, or a parsed object.
		 * @returns a map of Session id to the last observed running instant.
		 */
		function readRanAt(raw, now) {
			const map = new Map();
			let parsed;
			try {
				parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
			} catch {
				return map;
			}
			const entries = parsed !== null && typeof parsed === "object" ? parsed.at : undefined;
			if (entries === null || typeof entries !== "object") return map;
			for (const [sessionId, value] of Object.entries(entries)) {
				if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) continue;
				map.set(sessionId, value);
			}
			pruneRanAt(map, now);
			return map;
		}

		/**
		 * Drop observations older than the largest window anyone can configure, so
		 * the store cannot grow without bound.
		 *
		 * @param map - observed run instants.
		 * @param now - current epoch milliseconds.
		 * @returns whether the map changed.
		 */
		function pruneRanAt(map, now) {
			const floor = now - MAX_WINDOW_MINUTES * MINUTE_MS;
			let changed = false;
			for (const [sessionId, value] of map) {
				if (value < floor) {
					map.delete(sessionId);
					changed = true;
				}
			}
			return changed;
		}

		/**
		 * Record "this Session is running now" for every running Session. A run that
		 * ends keeps its last observed instant, which is what the window reads.
		 *
		 * @param map - observed run instants, mutated in place.
		 * @param sessions - Session list snapshot.
		 * @param statuses - status snapshot.
		 * @param now - current epoch milliseconds.
		 * @returns whether anything was added or advanced.
		 */
		function noteRunning(map, sessions, statuses, now) {
			const byId = sessions?.byId;
			if (byId === void 0 || byId === null) return false;
			let changed = false;
			for (const [sessionId, summary] of Object.entries(byId)) {
				const status = statusOf(statuses, sessionId);
				const running = status !== void 0 && status.running !== void 0 ? status.running : summary?.running;
				if (running !== true) continue;
				const previous = map.get(sessionId);
				/* A stamp per render would rewrite storage constantly; one per minute is enough. */
				if (previous !== void 0 && now - previous < MINUTE_MS) continue;
				map.set(sessionId, now);
				changed = true;
			}
			return pruneRanAt(map, now) || changed;
		}

		/**
		 * Serialize the observed-run store.
		 *
		 * @param map - observed run instants.
		 * @returns the JSON payload.
		 */
		function serializeRanAt(map) {
			const at = {};
			for (const [sessionId, value] of map) at[sessionId] = value;
			return JSON.stringify({ v: 1, at });
		}

		/**
		 * Normalize one persisted settings value. Missing keys default to on so a
		 * fresh install gets both behaviors without a migration step.
		 *
		 * @param value - parsed localStorage value.
		 * @returns complete settings object.
		 */
		function normalizeSettings(value) {
			const parsed = value !== null && typeof value === "object" ? value : {};
			const minutes = Number(parsed.windowMinutes);
			return {
				sortWorkspaces: parsed.sortWorkspaces !== false,
				workingGroup: parsed.workingGroup !== false,
				windowMinutes: Number.isFinite(minutes) && minutes > 0
					? Math.min(MAX_WINDOW_MINUTES, Math.max(MIN_WINDOW_MINUTES, Math.round(minutes)))
					: DEFAULT_SETTINGS.windowMinutes
			};
		}

		/**
		 * Clamp a typed window value without moving the field under the caret.
		 * The caller keeps the raw text; only the committed number is clamped.
		 *
		 * @param raw - text from the input.
		 * @returns a usable minute count, or undefined when the text is not a number yet.
		 */
		function parseWindowMinutes(raw) {
			const text = String(raw ?? "").trim();
			if (text === "") return undefined;
			const value = Number(text);
			if (!Number.isFinite(value) || value <= 0) return undefined;
			return Math.min(MAX_WINDOW_MINUTES, Math.max(MIN_WINDOW_MINUTES, Math.round(value)));
		}

		/**
		 * Recognize the shipped WorkspaceBrowser registration. The check is a
		 * shape test on purpose: on an unrecognized sidebar the plugin leaves the
		 * native rendering untouched instead of failing application boot.
		 *
		 * @param component - candidate registration component.
		 * @returns whether this is the shipped browser component.
		 */
		function isWorkspaceBrowser(component) {
			if (typeof component !== "function") return false;
			if (component.__dshWorkspacePriority === true) return false;
			if (component.__dshWorkspaceRecentSort === true) return false;
			if (component.name === "WorkspaceBrowser") return true;
			let source;
			try {
				source = Function.prototype.toString.call(component);
			} catch {
				return false;
			}
			return source.includes("storedWorkspaces") && source.includes("useWorkspaces") && source.includes("useSessionStatus");
		}

		/* ------------------------------------------------------------------ *
		 * Browser-local settings
		 * ------------------------------------------------------------------ */

		/** Read the browser-local settings; a broken value falls back to defaults. */
		function readSettings() {
			try {
				let raw = localStorage.getItem(SETTINGS_KEY);
				for (const legacy of LEGACY_SETTINGS_KEYS) {
					if (raw !== null) break;
					raw = localStorage.getItem(legacy);
				}
				return raw === null ? { ...DEFAULT_SETTINGS } : normalizeSettings(JSON.parse(raw));
			} catch {
				return { ...DEFAULT_SETTINGS };
			}
		}

		let settings = readSettings();
		const settingListeners = new Set();

		/** Stable snapshot for useSyncExternalStore. */
		function getSettings() {
			return settings;
		}

		/** Subscribe to same-tab setting writes. */
		function subscribeSettings(listener) {
			settingListeners.add(listener);
			return () => settingListeners.delete(listener);
		}

		/** Publish one atomic settings snapshot. */
		function publishSettings(next) {
			settings = next;
			try {
				localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
			} catch {
				/* Private browsing can refuse storage; the in-memory value still works. */
			}
			for (const listener of [...settingListeners]) {
				try {
					listener();
				} catch (error) {
					console.warn("[workspace-priority] settings listener failed:", error);
				}
			}
		}

		/** Read the persisted observed-run payload; a blocked store yields null. */
		function readRanStorage() {
			try {
				return localStorage.getItem(RAN_KEY);
			} catch {
				return null;
			}
		}

		/** Write one settings field. */
		function setSetting(key, value) {
			publishSettings(normalizeSettings({ ...settings, [key]: value }));
		}

		/**
		 * Locale-bound translator installed by apply(). Components read `props.t`
		 * when the slot binds one and fall back here, so a seat without a `t`
		 * prop never renders raw dictionary keys.
		 */
		let translate = (key) => key;

		/* ------------------------------------------------------------------ *
		 * Settings page
		 * ------------------------------------------------------------------ */

		/**
		 * The switch control: a themed checkbox shaped like the app's switch, so
		 * the bundle imports no Harness Client package.
		 */
		function ThemeSwitch({ checked, disabled, label, onChange }) {
			return React.createElement("input", {
				type: "checkbox",
				role: "switch",
				className: "dwbs-switch",
				checked: checked === true,
				disabled: disabled === true,
				"aria-label": label,
				onChange: (event) => onChange(event.target.checked)
			});
		}

		/** One switch preference row. */
		function SettingRow({ title, description, checked, onChange }) {
			return React.createElement(
				"div",
				{ className: "dwbs-row" },
				React.createElement(
					"div",
					{ className: "dwbs-row-body" },
					React.createElement("div", { className: "dwbs-row-title" }, title),
					React.createElement("div", { className: "dwbs-row-description" }, description)
				),
				React.createElement(ThemeSwitch, { checked, label: title, onChange })
			);
		}

		/**
		 * One numeric preference row. The field keeps its own draft text so typing
		 * "120" is not clamped to the minimum after the first digit; the value is
		 * committed on blur or Enter.
		 *
		 * @param props - row copy, committed value, bounds, and the commit callback.
		 * @returns the row element tree.
		 */
		function NumberRow({ title, description, value, min, max, onChange }) {
			const [draft, setDraft] = React.useState(() => String(value));
			const [focused, setFocused] = React.useState(false);
			React.useEffect(() => {
				if (!focused) setDraft(String(value));
			}, [value, focused]);
			const commit = () => {
				const next = parseWindowMinutes(draft);
				if (next === void 0) {
					setDraft(String(value));
					return;
				}
				setDraft(String(next));
				if (next !== value) onChange(next);
			};
			return React.createElement(
				"div",
				{ className: "dwbs-row" },
				React.createElement(
					"div",
					{ className: "dwbs-row-body" },
					React.createElement("label", { className: "dwbs-row-title", htmlFor: "dwbs-window" }, title),
					React.createElement("div", { className: "dwbs-row-description", id: "dwbs-window-help" }, description)
				),
				React.createElement("input", {
					id: "dwbs-window",
					className: "dwbs-number",
					type: "number",
					inputMode: "numeric",
					min,
					max,
					step: 5,
					value: draft,
					"aria-describedby": "dwbs-window-help",
					onFocus: () => setFocused(true),
					onBlur: () => {
						setFocused(false);
						commit();
					},
					onChange: (event) => setDraft(event.target.value),
					onKeyDown: (event) => {
						if (event.key === "Enter") commit();
						if (event.key === "Escape") {
							setDraft(String(value));
							event.currentTarget.blur();
						}
					}
				})
			);
		}

		/**
		 * The plugin's Settings page. Every control writes the same browser-local
		 * store the sidebar wrapper subscribes to, so a change lands without a
		 * reload.
		 *
		 * @param props - settings section props (localized `t` seat).
		 * @returns the section element tree.
		 */
		function WorkbenchSettingsSection(props) {
			const tr = typeof props?.t === "function" ? props.t : translate;
			const value = React.useSyncExternalStore(subscribeSettings, getSettings, getSettings);
			return React.createElement(
				"div",
				{ className: "dwbs-settings" },
				React.createElement("h2", { className: "dwbs-title" }, tr("settings.title")),
				React.createElement("div", { className: "dwbs-description" }, tr("settings.description")),
				React.createElement(SettingRow, {
					title: tr("settings.sortWorkspaces.title"),
					description: tr("settings.sortWorkspaces.description"),
					checked: value.sortWorkspaces,
					onChange: (next) => setSetting("sortWorkspaces", next)
				}),
				React.createElement(SettingRow, {
					title: tr("settings.workingGroup.title"),
					description: tr("settings.workingGroup.description"),
					checked: value.workingGroup,
					onChange: (next) => setSetting("workingGroup", next)
				}),
				React.createElement(NumberRow, {
					title: tr("settings.window.title"),
					description: tr("settings.window.description"),
					value: value.windowMinutes,
					min: MIN_WINDOW_MINUTES,
					max: MAX_WINDOW_MINUTES,
					onChange: (next) => setSetting("windowMinutes", next)
				}),
				React.createElement("div", { className: "dwbs-note" }, tr("settings.note"))
			);
		}

		const CSS = `
.dwbs-settings{display:flex;flex-direction:column;width:100%;max-width:720px;padding:4px 0 24px}
.dwbs-title{font-size:18px;line-height:26px;font-weight:600;color:var(--dsw-alias-label-primary);margin:0 0 4px}
.dwbs-description{font-size:13px;line-height:20px;color:var(--dsw-alias-label-tertiary);margin:0 0 16px}
.dwbs-row{display:flex;align-items:center;justify-content:space-between;gap:24px;padding:16px 0}
.dwbs-row + .dwbs-row{border-top:.5px solid var(--dsw-alias-border-l2)}
.dwbs-row:last-child{border-bottom:.5px solid var(--dsw-alias-border-l2)}
.dwbs-row-body{min-width:0;flex:1}
.dwbs-row-title{display:block;font-size:14px;line-height:20px;font-weight:500;color:var(--dsw-alias-label-primary)}
.dwbs-row-description{margin-top:4px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.dwbs-switch{appearance:none;-webkit-appearance:none;position:relative;flex:none;width:36px;height:20px;margin:0;border-radius:10px;background:var(--dsw-alias-border-l3,var(--dsw-alias-border-l2));cursor:pointer;transition:background .16s ease}
.dwbs-switch::after{content:"";position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:var(--dsw-alias-bg-l1,#fff);box-shadow:0 1px 2px rgba(0,0,0,.24);transition:transform .16s cubic-bezier(.2,.8,.2,1)}
.dwbs-switch:checked{background:var(--dsw-alias-brand-primary)}
.dwbs-switch:checked::after{transform:translateX(16px)}
.dwbs-switch:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,var(--dsw-alias-brand-primary));outline-offset:2px}
.dwbs-number{width:96px;height:28px;box-sizing:border-box;padding:0 8px;border-radius:var(--dsw-radius-m,6px);border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-l1);color:var(--dsw-alias-label-primary);font-size:13px}
.dwbs-number:focus-visible{border-color:var(--dsw-alias-border-l3);box-shadow:0 0 0 1px var(--dsw-alias-state-business-primary);outline:none}
.dwbs-note{margin-top:16px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}
/* The working set is a pin, not a folder: identical geometry, outline while
   collapsed and solid while expanded, so the two states read as one object. */
[data-dsh-workspace-priority]{
  --dwbs-pin-closed:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='1.8' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M12 17v5'/%3E%3Cpath d='M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z'/%3E%3C/svg%3E");
  --dwbs-pin-open:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='black' stroke='black' stroke-width='1.2' stroke-linejoin='round'%3E%3Cpath d='M12 17v5'/%3E%3Cpath d='M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z'/%3E%3C/svg%3E")
}
[data-dsh-workspace-priority] [data-row-key="workspace:__dsh_working_set__"] > span:first-of-type > svg{display:none}
[data-dsh-workspace-priority] [data-row-key="workspace:__dsh_working_set__"] > span:first-of-type::before{
  content:"";display:block;width:16px;height:16px;background-color:currentColor;
  -webkit-mask-image:var(--dwbs-pin-closed);mask-image:var(--dwbs-pin-closed);
  -webkit-mask-repeat:no-repeat;mask-repeat:no-repeat;
  -webkit-mask-position:center;mask-position:center;
  -webkit-mask-size:16px 16px;mask-size:16px 16px
}
[data-dsh-workspace-priority] [data-row-key="workspace:__dsh_working_set__"][aria-expanded="true"] > span:first-of-type::before{
  -webkit-mask-image:var(--dwbs-pin-open);mask-image:var(--dwbs-pin-open)
}
/* The group label reads as a section, not as one more folder name. */
[data-dsh-workspace-priority] [data-row-key="workspace:__dsh_working_set__"]{font-weight:600}
[data-dsh-workspace-priority] [data-row-key="workspace:__dsh_working_set__"] > span:nth-of-type(3) > span:first-child{font-weight:600}
`;

		/* ------------------------------------------------------------------ *
		 * Client plugin
		 * ------------------------------------------------------------------ */

		/**
		 * Wrap the shipped sidebar browser:
		 *
		 * 1. Project Workspace items in latest-activity order, so a Workspace with
		 *    a newer conversation rises to the top of the list.
		 * 2. Prepend one synthetic Workspace whose members are the engaged and
		 *    recently active Sessions, so the native browser renders the working
		 *    set with its own rows, status dots, hover actions and overflow.
		 *
		 * Both are snapshot projections: no Host state is written, no durable
		 * Workspace order changes, and unwrapping restores the native list.
		 *
		 * @param ctx - client root context.
		 */
		function apply(ctx) {
			if (ctx === void 0 || ctx.slots === void 0) return;

			const locale = typeof ctx.get === "function" ? ctx.get("locale") : void 0;
			const tr =
				locale !== void 0 && typeof locale.bind === "function"
					? locale.bind(NS)
					: (key) => (typeof document !== "undefined" && document.documentElement.lang.startsWith("zh") ? zh[key] ?? key : en[key] ?? key);

			translate = tr;

			if (locale !== void 0 && typeof locale.register === "function") {
				ctx.effect(() => locale.register(NS, { zh, en }), "workspace-priority: dictionaries");
			}

			ctx.effect(() => {
				if (typeof document === "undefined") return () => {};
				if (document.querySelector(`style[data-plugin-css=${JSON.stringify(STYLE_ID)}]`) !== null) return () => {};
				const tag = document.createElement("style");
				tag.dataset.plugin = "dsh-workspace-priority";
				tag.dataset.pluginCss = STYLE_ID;
				tag.textContent = CSS;
				document.head.appendChild(tag);
				return () => tag.remove();
			}, "workspace-priority: styles");

			ctx.effect(() => {
				if (typeof window === "undefined") return () => {};
				const onStorage = (event) => {
					if (event.key !== SETTINGS_KEY) return;
					try {
						publishSettings(normalizeSettings(event.newValue === null ? null : JSON.parse(event.newValue)));
					} catch {
						/* Another tab wrote an unusable value; keep the current settings. */
					}
				};
				window.addEventListener("storage", onStorage);
				return () => window.removeEventListener("storage", onStorage);
			}, "workspace-priority: settings sync");

			/* Two entry points to one page: the Settings nav row and a Plugins-page tab. */
			ctx.slots.inject("settings.section", () =>
				ctx.slots.register(
					{
						name: "settings.section",
						id: "workspace-priority",
						order: 40,
						label: () => tr("settings.nav"),
						locale: NS
					},
					WorkbenchSettingsSection
				)
			);

			ctx.slots.inject("settings.plugins.tab", () =>
				ctx.slots.register(
					{
						name: "settings.plugins.tab",
						id: "workspace-priority",
						order: 60,
						label: () => tr("settings.tab"),
						locale: NS
					},
					WorkbenchSettingsSection
				)
			);

			/** @type {{ entry: object, wrapper: Function, original: Function } | null} */
			let installed = null;
			let reportedMissing = false;

			const restore = () => {
				if (installed === null) return;
				if (installed.entry.component === installed.wrapper) installed.entry.component = installed.original;
				else if (installed.entry.component !== installed.original) {
					console.warn("[workspace-priority] the sidebar registration changed under the wrapper; nothing restored");
				}
				installed = null;
			};

			const install = () => {
				let entry;
				try {
					entry = ctx.slots.entries("sidebar.workspaces").find((candidate) => isWorkspaceBrowser(candidate.component));
				} catch (error) {
					console.warn("[workspace-priority] cannot inspect the sidebar registration:", error);
					return;
				}
				if (entry === void 0) {
					if (!reportedMissing) {
						reportedMissing = true;
						console.info("[workspace-priority] no WorkspaceBrowser registration found; the native sidebar renders unchanged");
					}
					return;
				}
				if (installed !== null && installed.entry === entry && entry.component === installed.wrapper) return;

				restore();
				const Original = entry.component;

				function WorkspaceBrowserPriority(props) {
					if (
						typeof props.useStore !== "function" ||
						typeof props.useSessions !== "function" ||
						typeof props.useSessionStatus !== "function" ||
						typeof props.useWorkspaces !== "function"
					) {
						/* Capability is fixed per registration, so hook order stays stable. */
						return Original(props);
					}

					const groupBy = props.useStore((state) => state.groupBy);
					const groupsExpanded = props.useStore((state) => state.groupExpansion);
					const sessions = props.useSessions((state) => state);
					const statuses = props.useSessionStatus((state) => state);
					/* Two narrow selectors: a Workspace phase flip must not re-render the list. */
					const realItems = props.useWorkspaces((state) => state.items);
					const archivedSessionIds = props.useWorkspaces((state) => state.archivedSessionIds);
					const prefs = React.useSyncExternalStore(subscribeSettings, getSettings, getSettings);

					const workingActive = prefs.workingGroup && groupBy === "workspace";

					/* The window slides out silently, so the clock is the only thing that can retire a row. */
					const [clock, setClock] = React.useState(() => Date.now());
					React.useEffect(() => {
						if (!workingActive) return undefined;
						const timer = setInterval(() => setClock(Date.now()), TICK_MS);
						return () => clearInterval(timer);
					}, [workingActive]);

					const archivedSet = React.useMemo(() => new Set(archivedSessionIds ?? []), [archivedSessionIds]);

					/* Observed runs, loaded once so a reload keeps the window populated. */
					const ranAtRef = React.useRef(void 0);
					if (ranAtRef.current === void 0) ranAtRef.current = readRanAt(readRanStorage(), clock);
					const ranAt = ranAtRef.current;
					noteRunning(ranAt, sessions, statuses, clock);

					React.useEffect(() => {
						const timer = setInterval(() => {
							try {
								localStorage.setItem(RAN_KEY, serializeRanAt(ranAt));
							} catch {
								/* Private browsing: the in-memory store still drives this page. */
							}
						}, TICK_MS);
						return () => clearInterval(timer);
					}, [ranAt]);

					const workingMembers = React.useMemo(
						() =>
							workingActive
								? collectWorkingMembers({
										sessions,
										statuses,
										archivedSessionIds,
										ranAt,
										now: clock,
										windowMinutes: prefs.windowMinutes
									})
								: [],
						[workingActive, sessions, statuses, archivedSessionIds, clock, prefs.windowMinutes, ranAt]
					);

					/* The hover card reports the oldest member activity, not the epoch. */
					const workingCreatedAt = React.useMemo(() => {
						let oldest = Number.POSITIVE_INFINITY;
						for (const sessionId of workingMembers) {
							const updatedAt = sessionUpdatedAt(sessions.byId[sessionId]);
							if (updatedAt > 0 && updatedAt < oldest) oldest = updatedAt;
						}
						return Number.isFinite(oldest) ? oldest : undefined;
					}, [workingMembers, sessions.byId]);

					const workingItem = React.useMemo(() => {
						if (!workingActive || workingMembers.length === 0) return undefined;
						const title = tr("group.title").replace("{count}", String(workingMembers.length));
						return buildWorkingWorkspace(workingMembers, title, workingCreatedAt);
					}, [workingActive, workingMembers, workingCreatedAt, tr]);

					const projectedItems = React.useMemo(() => {
						const ordered = prefs.sortWorkspaces
							? sortWorkspaceItems(realItems, sessions.byId, archivedSet)
							: realItems;
						if (workingItem === void 0) return ordered;
						return [workingItem, ...ordered];
					}, [prefs.sortWorkspaces, realItems, sessions.byId, archivedSet, workingItem]);

					/* First appearance opens the group instead of showing an empty heading. */
					const workingExpanded = groupsExpanded === void 0 ? void 0 : groupsExpanded[WORKING_ID];
					React.useEffect(() => {
						if (workingItem === void 0 || workingExpanded !== void 0) return;
						props.actions.setGroupExpanded(WORKING_ID, true);
					}, [workingItem, workingExpanded, props.actions]);

					/*
					 * Project one derived snapshot per native Workspace snapshot. The
					 * cached object is what keeps useSyncExternalStore from observing a
					 * fresh value on every call.
					 */
					const useWorkspaces = React.useMemo(() => {
						let previousState;
						let projected;
						return (selector) =>
							props.useWorkspaces((state) => {
								if (state !== previousState) {
									previousState = state;
									projected = state.items === realItems ? { ...state, items: projectedItems } : state;
								}
								return selector(projected);
							});
					}, [projectedItems, realItems, props.useWorkspaces]);

					/*
					 * Workspace actions are keyed by id. The virtual group has no Host
					 * record, so every action that would address it resolves as a no-op
					 * instead of surfacing a Host failure; a drag that lands on it moves
					 * the Workspace to the real top, and a durable reorder is withheld
					 * while the recency projection is active, because it would be
					 * invisible.
					 */
					const guards = React.useMemo(
						() => ({
							/* A virtual Workspace cannot own a Session: no "+", no drag handle. */
							useWorkspaceAccess: (workspaceId, action) =>
								workspaceId === WORKING_ID ? false : props.useWorkspaceAccess(workspaceId, action),
							renameWorkspace: (workspaceId, title) =>
								workspaceId === WORKING_ID ? Promise.resolve() : props.renameWorkspace(workspaceId, title),
							deleteWorkspace: (workspaceId) =>
								workspaceId === WORKING_ID ? Promise.resolve() : props.deleteWorkspace(workspaceId),
							insertWorkspaceBefore: (workspaceId, beforeWorkspaceId) => {
								if (workspaceId === WORKING_ID) return Promise.resolve();
								if (prefs.sortWorkspaces) return Promise.resolve();
								const anchor = beforeWorkspaceId === WORKING_ID
									? (realItems.find((workspace) => workspace.workspaceId !== WORKING_ID)?.workspaceId)
									: beforeWorkspaceId;
								return props.insertWorkspaceBefore(workspaceId, anchor);
							},
							startSession: (workspaceId, options) =>
								workspaceId === WORKING_ID ? props.startSession(undefined, options) : props.startSession(workspaceId, options)
						}),
						[
							prefs.sortWorkspaces,
							realItems,
							props.useWorkspaceAccess,
							props.renameWorkspace,
							props.deleteWorkspace,
							props.insertWorkspaceBefore,
							props.startSession
						]
					);

					/*
					 * Store writes are keyed by the same ids. The expansion bit of the
					 * virtual group must survive retainAccountKeys — otherwise the
					 * auto-expand below would re-add it on every prune, so that key is
					 * left alone. The Session-order writes are stripped instead: a drag
					 * inside the virtual group must not rewrite the persisted manual
					 * order, and pinning must not copy the virtual account.
					 */
					const actions = React.useMemo(
						() => ({
							...props.actions,
							setSessionOrder: (accountKey, order, initialOrders) =>
								accountKey === WORKING_ID
									? undefined
									: props.actions.setSessionOrder(accountKey, order, initialOrders),
							pinSessionOrder: (sessionId, accountKeys, source) =>
								props.actions.pinSessionOrder(sessionId, (accountKeys ?? []).filter((key) => key !== WORKING_ID), source),
							syncSessionOrders: (orders) => {
								if (orders === void 0 || orders === null || orders[WORKING_ID] === void 0) {
									props.actions.syncSessionOrders(orders);
									return;
								}
								const rest = { ...orders };
								delete rest[WORKING_ID];
								props.actions.syncSessionOrders(rest);
							}
						}),
						[props.actions]
					);

					const tree = Original({
						...props,
						...guards,
						actions,
						useWorkspaces
					});

					return React.createElement("div", { "data-dsh-workspace-priority": "", style: { display: "contents" } }, tree);
				}

				WorkspaceBrowserPriority.__dshWorkspacePriority = true;
				entry.component = WorkspaceBrowserPriority;
				installed = { entry, wrapper: WorkspaceBrowserPriority, original: Original };
			};

			ctx.effect(() => {
				install();
				const off = ctx.slots.subscribe("sidebar.workspaces", () => {
					install();
				});
				return () => {
					off();
					restore();
				};
			}, "workspace-priority: wrap the sidebar WorkspaceBrowser");
		}

		exports.apply = apply;
		exports.inject = ["slots", "locale"];
		exports.__test = {
			WORKING_ID,
			CSS,
			SETTINGS_KEY,
			LEGACY_SETTINGS_KEYS,
			readSettings,
			DEFAULT_SETTINGS,
			normalizeSettings,
			parseWindowMinutes,
			RAN_KEY,
			readRanAt,
			pruneRanAt,
			noteRunning,
			serializeRanAt,
			isRealSession,
			sessionUpdatedAt,
			latestActivityAt,
			sortWorkspaceItems,
			isEngaged,
			hasRunningChild,
			collectWorkingMembers,
			buildWorkingWorkspace,
			isWorkspaceBrowser
		};
		return module.exports;
	}
});
