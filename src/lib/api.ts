import { invoke } from "@tauri-apps/api/core";

/* ---------- 与 Rust 侧结构体一一对应的类型 ---------- */

export type InstallMode = "symlink" | "copy";

/** 矩阵单元格状态。foreign 合并了内核的 ForeignLink 与 Dangling——
 *  两者都能被本工具直接接管，用户不需要区分；只有 conflict 需要先去迁移。 */
export type CellKind = "none" | "symlink" | "copy" | "diverged" | "conflict" | "foreign";

export type EntryKind =
  | "managed"
  | "copied"
  | "diverged"
  | "foreignLink"
  | "unmanaged"
  | "dangling";

export type Bootstrap = {
  /** 展示形态，如 ~/.skills-store */
  storePath: string;
  /** 绝对路径，交给系统的操作（在访达中显示等）必须用它 */
  storeFull: string;
  storeExists: boolean;
  node: string | null;
  nodeDesc: string;
  projects: string[];
  agentCount: number;
  installedAgents: number;
  cliSource: string;
  appVersion: string;
  agents: AgentView[];
};

export type AgentView = {
  id: string;
  displayName: string;
  projectDir: string | null;
  globalDir: string | null;
  installed: boolean;
  enabled: boolean;
};

export type LibrarySkill = {
  name: string;
  path: string;
  description: string | null;
  source: string | null;
  hash: string | null;
  updatedAt: string | null;
  links: string[];
};

export type TargetView = { dir: string; agents: string[]; exists: boolean; full: string };
export type CellView = { skill: string; dir: string; kind: CellKind; note: string | null };
export type MatrixState = { targets: TargetView[]; cells: CellView[] };

export type MatrixChange = {
  skill: string;
  dir: string;
  op: "install" | "remove" | "switch" | "overwrite";
  mode?: InstallMode;
};

export type OpResult = MatrixChange & { ok: boolean; error: string | null };

export type RegistryHit = { pkg: string; skill: string; installs: string; desc: string };
export type AcquireResult = { name: string; source: string | null; hash: string | null };
export type UpdateResult = { name: string; changed: boolean; message: string };
export type BackRef = { dir: string; kind: EntryKind };

export type ScatteredItem = {
  name: string;
  dir: string;
  path: string;
  agents: string[];
  size: string;
  duplicate: boolean;
  suggestedName: string;
};
export type DanglingItem = { path: string; display: string; target: string };
export type ScatteredReport = { items: ScatteredItem[]; dangling: DanglingItem[] };
export type MigrateResult = { name: string; backup: string | null; backfilled: boolean };

/* ---------- 命令封装 ---------- */

export const api = {
  bootstrap: () => invoke<Bootstrap>("bootstrap"),
  initStore: () => invoke<void>("init_store"),
  setStorePath: (path: string) => invoke<void>("set_store_path", { path }),
  setNodePath: (path: string | null) => invoke<string>("set_node_path", { path }),
  setManagedAgents: (agentIds: string[]) =>
    invoke<AgentView[]>("set_managed_agents", { agentIds }),
  projectsAdd: (path: string) => invoke<string[]>("projects_add", { path }),
  projectsRemove: (path: string) => invoke<string[]>("projects_remove", { path }),
  projectDirCount: (path: string) => invoke<number>("project_dir_count", { path }),

  listStoreSkills: () => invoke<LibrarySkill[]>("list_store_skills"),
  listBackrefs: (name: string) => invoke<BackRef[]>("list_backrefs", { name }),
  deleteSkill: (name: string, alsoUnlink: boolean) =>
    invoke<void>("delete_skill", { name, alsoUnlink }),
  updateSkill: (name: string) => invoke<UpdateResult>("update_skill", { name }),
  updateAll: () => invoke<UpdateResult[]>("update_all"),

  matrixState: (scope: string) => invoke<MatrixState>("matrix_state", { scope }),
  applyMatrix: (scope: string, changes: MatrixChange[]) =>
    invoke<OpResult[]>("apply_matrix", { scope, changes }),

  searchRegistry: (query: string, owner?: string) =>
    invoke<RegistryHit[]>("search_registry", { query, owner: owner || null }),
  acquireSkill: (pkg: string, skill: string | null) =>
    invoke<AcquireResult>("acquire_skill", { pkg, skill }),

  listScattered: () => invoke<ScatteredReport>("list_scattered"),
  migrateScattered: (path: string, newName: string, backfill: boolean, keepBackup: boolean) =>
    invoke<MigrateResult>("migrate_scattered", { path, newName, backfill, keepBackup }),
  cleanDangling: () => invoke<number>("clean_dangling"),
};

/** Rust 侧的错误已经压成一句中文，这里只负责兜住非 Error 的抛出物。 */
export function errMsg(e: unknown): string {
  if (typeof e === "string") return e;
  if (e instanceof Error) return e.message;
  return String(e);
}
