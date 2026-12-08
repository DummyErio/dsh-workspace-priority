/**
 * Host half of dsh-workspace-priority.
 *
 * Every behavior is browser-local: the plugin only changes how the sidebar
 * projects already-loaded Workspace and Session snapshots. It never writes the
 * Host's durable Workspace order, never moves a Session, and performs no
 * network request of its own.
 *
 * @returns nothing.
 */
export function apply() {}
