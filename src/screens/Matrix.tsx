import { useMemo, useState } from "react";
import { AppShell } from "../components/AppShell";
import { Badge, Btn, Dialog, EmptyState, Icon, Path, Skeleton, Spinner, T, TopProgress, fs } from "../components/ui";
import {
  api,
  errMsg,
  type CellKind,
  type InstallMode,
  type MatrixChange,
  type MatrixState,
  type OpResult,
} from "../lib/api";
import { useAppData, useAsync, useNav, useToast } from "../lib/shell";

type Install = { mode: InstallMode; diverged?: boolean };
/** skill 名 → 目标目录 → 安装记录（不存在即未安装） */
type Draft = Record<string, Record<string, Install>>;

const CELL_STYLE: Record<CellKind, { bg: string; border: string }> = {
  none: { bg: "transparent", border: T.border },
  symlink: { bg: "#f0fdf4", border: "#bbf7d0" },
  copy: { bg: "#eff6ff", border: "#bfdbfe" },
  diverged: { bg: "#fffbeb", border: "#fde68a" },
  conflict: { bg: "#fffbeb", border: "#fde68a" },
  foreign: { bg: T.muted, border: T.border },
};

const CELL_TITLE: Record<CellKind, string> = {
  none: "点击安装到这里",
  symlink: "软链接安装 · 点击可切换方式或移除",
  copy: "复制安装 · 点击可切换方式或移除",
  diverged: "复制安装，但两边内容已不一致 · 点击查看可用操作",
  conflict: "该目录下已存在同名真实目录，点击去散落页迁移它",
  foreign: "这里有一个指向库外或已失效的软链接 · 点击可由本工具接管",
};

/** 已装格子的操作菜单 */
function CellMenu({
  kind,
  skill,
  dir,
  alignRight,
  dropUp,
  onSwitch,
  onRemove,
  onOverwrite,
  onClose,
}: {
  kind: CellKind;
  skill: string;
  dir: string;
  alignRight: boolean;
  dropUp: boolean;
  onSwitch: (mode: InstallMode) => void;
  onRemove: () => void;
  onOverwrite: () => void;
  onClose: () => void;
}) {
  const Item = ({
    icon,
    label,
    desc,
    disabled,
    danger,
    onClick,
  }: {
    icon: string;
    label: string;
    desc?: string;
    disabled?: boolean;
    danger?: boolean;
    onClick?: () => void;
  }) => (
    <button
      disabled={disabled}
      onClick={onClick}
      title={disabled ? "两边内容已不一致，无法直接切换" : undefined}
      style={{
        display: "flex",
        gap: 8,
        width: "100%",
        padding: "7px 8px",
        border: "none",
        borderRadius: 6,
        background: "transparent",
        cursor: disabled ? "not-allowed" : "pointer",
        opacity: disabled ? 0.45 : 1,
        textAlign: "left",
        color: danger ? T.destructive : T.fg,
        fontSize: fs.aux,
      }}
    >
      <Icon name={icon} size={14} color={danger ? T.destructive : T.mutedFg} style={{ marginTop: 1 }} />
      <span style={{ minWidth: 0 }}>
        {label}
        {desc && (
          <div style={{ fontSize: fs.badge, color: T.mutedFg, marginTop: 1, lineHeight: 1.5 }}>{desc}</div>
        )}
      </span>
    </button>
  );

  return (
    <>
      <div onClick={onClose} style={{ position: "fixed", inset: 0, zIndex: 29 }} />
      <div
        style={{
          position: "absolute",
          zIndex: 30,
          ...(dropUp ? { bottom: "100%", marginBottom: 4 } : { top: "100%", marginTop: 4 }),
          ...(alignRight ? { right: 4 } : { left: 4 }),
          width: 228,
          padding: 4,
          background: T.bg,
          border: "1px solid " + T.border,
          borderRadius: T.rBtn,
          boxShadow: "0 8px 24px rgba(0,0,0,.12)",
          textAlign: "left",
        }}
      >
        {kind === "diverged" && (
          <div
            style={{
              display: "flex",
              gap: 7,
              padding: "8px 8px 9px",
              margin: 2,
              background: "#fffbeb",
              border: "1px solid #fde68a",
              borderRadius: 6,
            }}
          >
            <Icon name="alert" size={14} color={T.warning} style={{ marginTop: 1 }} />
            <div style={{ fontSize: fs.badge, color: "#78350f", lineHeight: 1.55 }}>
              <strong>{skill}</strong> 在 <span style={{ fontFamily: T.mono }}>{dir}</span>{" "}
              的副本与仓库实体已不一致，切换方式会覆盖其中一边。
            </div>
          </div>
        )}

        {kind === "symlink" && (
          <Item icon="copy" label="改为复制" desc="在目标目录留一份独立副本" onClick={() => onSwitch("copy")} />
        )}
        {kind === "copy" && (
          <Item icon="link" label="改为软链接" desc="删除副本，改为指向仓库" onClick={() => onSwitch("symlink")} />
        )}
        {kind === "diverged" && (
          <>
            <Item icon="link" label="改为软链接" desc="需先消除差异" disabled />
            <Item icon="swap" label="用仓库版本覆盖本地" desc="丢弃本地改动，重新复制一份" onClick={onOverwrite} />
          </>
        )}
        <Item icon="unlink" label="从此处移除" danger onClick={onRemove} />
      </div>
    </>
  );
}

export default function Matrix() {
  const { go } = useNav();
  const { boot, refresh } = useAppData();
  const { say } = useToast();

  const [scope, setScope] = useState("global");
  const [scopeOpen, setScopeOpen] = useState(false);
  const [hoverDir, setHoverDir] = useState<string | null>(null);
  const [defaultMode, setDefaultMode] = useState<InstallMode>("symlink");
  const [menu, setMenu] = useState<{ skill: string; dir: string } | null>(null);
  const [applying, setApplying] = useState(false);
  const [result, setResult] = useState<OpResult[] | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);

  const skills = useAsync(() => api.listStoreSkills(), []);
  const matrix = useAsync<MatrixState>(() => api.matrixState(scope), [scope]);

  const isGlobal = scope === "global";
  const targets = matrix.data?.targets ?? [];
  const rows = skills.data ?? [];

  /** 服务端返回的真实状态：skill → dir → CellKind */
  const actual = useMemo(() => {
    const m: Record<string, Record<string, { kind: CellKind; note: string | null }>> = {};
    for (const c of matrix.data?.cells ?? []) {
      (m[c.skill] ??= {})[c.dir] = { kind: c.kind, note: c.note };
    }
    return m;
  }, [matrix.data]);

  /** 由真实状态推导出可编辑的草稿（只含可切换的两种安装方式） */
  const initial = useMemo<Draft>(() => {
    const d: Draft = {};
    for (const [skill, dirs] of Object.entries(actual)) {
      for (const [dir, { kind }] of Object.entries(dirs)) {
        if (kind === "symlink") (d[skill] ??= {})[dir] = { mode: "symlink" };
        else if (kind === "copy") (d[skill] ??= {})[dir] = { mode: "copy" };
        else if (kind === "diverged") (d[skill] ??= {})[dir] = { mode: "copy", diverged: true };
      }
    }
    return d;
  }, [actual]);

  const view = draft ?? initial;

  const kindOf = (skill: string, dir: string): CellKind => {
    const real = actual[skill]?.[dir]?.kind;
    // conflict / foreign 不是草稿能改的状态，直接透传
    if (real === "conflict" || real === "foreign") return real;
    const inst = view[skill]?.[dir];
    if (!inst) return "none";
    if (inst.mode === "copy") return inst.diverged ? "diverged" : "copy";
    return "symlink";
  };

  const setCell = (skill: string, dir: string, inst: Install | null) =>
    setDraft((prev) => {
      const base = prev ?? initial;
      const row = { ...(base[skill] ?? {}) };
      if (inst) row[dir] = inst;
      else delete row[dir];
      return { ...base, [skill]: row };
    });

  const onCellClick = (skill: string, dir: string) => {
    const kind = kindOf(skill, dir);
    if (kind === "conflict") {
      go("散落 skill");
      return;
    }
    if (kind === "none" || kind === "foreign") setCell(skill, dir, { mode: defaultMode });
    else setMenu({ skill, dir });
  };

  /** 与真实状态比对得出待提交的变更 */
  const changes = useMemo<MatrixChange[]>(() => {
    const out: MatrixChange[] = [];
    for (const k of rows) {
      const before = initial[k.name] ?? {};
      const after = view[k.name] ?? {};
      const dirs = new Set([...Object.keys(before), ...Object.keys(after)]);
      for (const d of dirs) {
        const b = before[d];
        const a = after[d];
        if (!b && a) out.push({ skill: k.name, dir: d, op: "install", mode: a.mode });
        else if (b && !a) out.push({ skill: k.name, dir: d, op: "remove" });
        else if (b && a && b.mode !== a.mode)
          out.push({ skill: k.name, dir: d, op: "switch", mode: a.mode });
        else if (b?.diverged && a && !a.diverged)
          out.push({ skill: k.name, dir: d, op: "overwrite", mode: "copy" });
      }
    }
    return out;
  }, [rows, initial, view]);

  const counts = {
    install: changes.filter((c) => c.op === "install").length,
    remove: changes.filter((c) => c.op === "remove").length,
    switch: changes.filter((c) => c.op === "switch").length,
    overwrite: changes.filter((c) => c.op === "overwrite").length,
  };

  const opLabel = (c: MatrixChange) =>
    c.op === "remove"
      ? "移除"
      : c.op === "overwrite"
      ? "用仓库版本覆盖"
      : c.op === "install"
      ? c.mode === "copy"
        ? "复制安装"
        : "软链接安装"
      : c.mode === "copy"
      ? "改为复制"
      : "改为软链接";

  const apply = async () => {
    setApplying(true);
    try {
      const rs = await api.applyMatrix(scope, changes);
      setResult(rs);
      setDraft(null);
      matrix.reload();
      skills.reload();
      refresh();
    } catch (e) {
      say(errMsg(e), "err");
    } finally {
      setApplying(false);
    }
  };

  const scopeLabel = isGlobal ? "全局" : (scope.split("/").pop() ?? scope);

  /* ---------------- 非正常态 ---------------- */

  if (matrix.error || skills.error)
    return (
      <AppShell title="链接矩阵">
        <EmptyState
          icon="alert"
          tone="danger"
          title="无法读取当前状态"
          desc={<span style={{ fontFamily: T.mono, fontSize: fs.aux }}>{matrix.error ?? skills.error}</span>}
          actions={
            <Btn
              variant="primary"
              onClick={() => {
                matrix.reload();
                skills.reload();
              }}
            >
              <Icon name="refresh" size={15} color={T.primaryFg} />
              重试
            </Btn>
          }
        />
      </AppShell>
    );

  if (matrix.loading || skills.loading)
    return (
      <AppShell title="链接矩阵">
        <div style={{ flex: 1, padding: 24, display: "flex", flexDirection: "column", gap: 16 }}>
          <div style={{ display: "flex", gap: 12 }}>
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} w={110} h={42} r={8} />
            ))}
          </div>
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} style={{ display: "flex", gap: 12, alignItems: "center" }}>
              <Skeleton w={180} />
              <div style={{ flex: 1 }} />
              {Array.from({ length: 5 }).map((_, j) => (
                <Skeleton key={j} w={110} h={22} r={6} />
              ))}
            </div>
          ))}
        </div>
      </AppShell>
    );

  if (rows.length === 0)
    return (
      <AppShell title="链接矩阵">
        <EmptyState
          icon="grid"
          title="仓库里还没有 skill"
          desc="矩阵展示的是「仓库中的 skill」与「各 agent 目录」的安装关系。先入库至少一个 skill。"
          actions={
            <Btn variant="primary" onClick={() => go("发现")}>
              <Icon name="search" size={15} color={T.primaryFg} />
              去发现页搜索
            </Btn>
          }
        />
      </AppShell>
    );

  if (targets.length === 0)
    return (
      <AppShell title="链接矩阵">
        <EmptyState
          icon="folder"
          title={isGlobal ? "没有检测到可用的目标目录" : "这个项目里没有可用的 agent 目录"}
          desc={
            isGlobal ? (
              <>
                本机未发现任何已安装 agent 的 skill 目录（如 <Path size={fs.body}>~/.claude/skills</Path>、
                <Path size={fs.body}>~/.codex/skills</Path>）。装好 agent 后回到这里，或登记一个项目按项目作用域配置。
              </>
            ) : (
              "已登记的项目下没有找到任何已安装 agent 的目录。"
            )
          }
          actions={
            <>
              <Btn variant="primary" onClick={matrix.reload}>
                <Icon name="refresh" size={15} color={T.primaryFg} />
                重新检测
              </Btn>
              <Btn onClick={() => go("设置")}>
                <Icon name="folder" size={15} />
                登记项目目录
              </Btn>
            </>
          }
        />
      </AppShell>
    );

  /* ---------------- 正常态 ---------------- */

  const okCount = result?.filter((r) => r.ok).length ?? 0;
  const failed = result?.filter((r) => !r.ok) ?? [];

  return (
    <AppShell
      title="链接矩阵"
      subtitle="点空格安装，点已装的格子切换方式或移除"
      actions={
        <>
          <div
            style={{
              display: "inline-flex",
              gap: 2,
              padding: 2,
              flexShrink: 0,
              background: T.muted,
              borderRadius: T.rBtn,
            }}
          >
            {(
              [
                ["symlink", "软链接", "link"],
                ["copy", "复制", "copy"],
              ] as [InstallMode, string, string][]
            ).map(([m, label, icon]) => {
              const on = defaultMode === m;
              return (
                <button
                  key={m}
                  onClick={() => setDefaultMode(m)}
                  title={
                    m === "symlink"
                      ? "新装的 skill 用软链接指向仓库，仓库更新后自动生效"
                      : "新装的 skill 复制成独立副本，可随项目一起提交 git，但需要手动同步更新"
                  }
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 5,
                    padding: "5px 10px",
                    borderRadius: 6,
                    border: "1px solid " + (on ? T.border : "transparent"),
                    background: on ? T.bg : "transparent",
                    color: on ? T.fg : T.mutedFg,
                    fontSize: fs.aux,
                    fontWeight: on ? 500 : 400,
                    whiteSpace: "nowrap",
                    cursor: "pointer",
                  }}
                >
                  <Icon name={icon} size={14} color={on ? (m === "copy" ? T.info : T.success) : T.mutedFg} />
                  {label}
                </button>
              );
            })}
          </div>

          <div style={{ position: "relative" }}>
            <Btn onClick={() => setScopeOpen((v) => !v)}>
              <Icon name="folder" size={15} />
              作用域：{scopeLabel}
              <Icon name="chevronDown" size={14} />
            </Btn>
            {scopeOpen && (
              <div
                style={{
                  position: "absolute",
                  top: "calc(100% + 6px)",
                  right: 0,
                  width: 320,
                  background: T.bg,
                  border: "1px solid " + T.border,
                  borderRadius: T.rBtn,
                  boxShadow: "0 8px 24px rgba(0,0,0,.12)",
                  padding: 4,
                  zIndex: 40,
                }}
              >
                {["global", ...(boot?.projects ?? [])].map((p) => (
                  <button
                    key={p}
                    onClick={() => {
                      setScope(p);
                      setScopeOpen(false);
                      setMenu(null);
                      setDraft(null);
                    }}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      width: "100%",
                      padding: "7px 9px",
                      border: "none",
                      borderRadius: 6,
                      background: p === scope ? T.muted : "transparent",
                      cursor: "pointer",
                      fontSize: fs.body,
                      textAlign: "left",
                    }}
                  >
                    <Icon name={p === "global" ? "grid" : "folder"} size={14} color={T.mutedFg} />
                    <span
                      style={{
                        fontFamily: p === "global" ? undefined : T.mono,
                        fontSize: p === "global" ? fs.body : fs.aux,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {p === "global" ? "全局" : p}
                    </span>
                  </button>
                ))}
                {(boot?.projects ?? []).length === 0 && (
                  <div style={{ padding: "8px 9px", fontSize: fs.badge, color: T.mutedFg, lineHeight: 1.6 }}>
                    还没有登记项目。到设置页添加项目目录后，就能按项目作用域安装。
                  </div>
                )}
              </div>
            )}
          </div>
          <Btn onClick={() => go("设置")}>管理项目</Btn>
        </>
      }
      overlay={
        <>
          {applying && <TopProgress />}
          {result && (
            <Dialog
              title="变更结果"
              desc={`${okCount} 项成功${failed.length ? `，${failed.length} 项失败` : ""}`}
              width={600}
              onClose={() => setResult(null)}
              footer={
                <Btn variant="primary" onClick={() => setResult(null)}>
                  知道了
                </Btn>
              }
            >
              <div style={{ border: "1px solid " + T.border, borderRadius: T.rBtn, overflow: "hidden" }}>
                {result.map((r, i) => (
                  <div
                    key={i}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      padding: "9px 12px",
                      borderBottom: i < result.length - 1 ? "1px solid " + T.border : undefined,
                      background: r.ok ? undefined : "#fffbeb",
                    }}
                  >
                    <Icon
                      name={r.ok ? "check" : "alert"}
                      size={14}
                      color={r.ok ? T.success : T.warning}
                      style={{ marginTop: r.ok ? 0 : 2, flexShrink: 0 }}
                    />
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontSize: fs.aux, fontFamily: T.mono }}>
                        {opLabel(r)} {r.skill} → {r.dir}
                      </div>
                      {r.error && (
                        <div style={{ fontSize: fs.badge, color: "#b45309", marginTop: 2, lineHeight: 1.5 }}>
                          {r.error}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </Dialog>
          )}
        </>
      }
    >
      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
        {!isGlobal && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              margin: "16px 24px 0",
              padding: "8px 12px",
              background: T.muted,
              borderRadius: T.rBtn,
            }}
          >
            <Icon name="folder" size={15} color={T.mutedFg} />
            <span style={{ fontSize: fs.aux, color: T.mutedFg }}>项目作用域，安装到</span>
            <Path size={fs.aux}>{scope}</Path>
          </div>
        )}

        <div style={{ flex: 1, overflow: "auto", padding: "16px 24px 92px" }}>
          <table style={{ borderCollapse: "separate", borderSpacing: 0, fontSize: fs.body }}>
            <thead>
              <tr>
                <th
                  style={{
                    position: "sticky",
                    left: 0,
                    background: T.bg,
                    textAlign: "left",
                    padding: "0 16px 10px 0",
                    minWidth: 200,
                    zIndex: 2,
                  }}
                >
                  <span style={{ fontSize: fs.aux, color: T.mutedFg, fontWeight: 500 }}>skill / Agent</span>
                </th>
                {targets.map((t, ti) => (
                  <th
                    key={t.dir}
                    onMouseEnter={() => setHoverDir(t.dir)}
                    onMouseLeave={() => setHoverDir(null)}
                    style={{ padding: "0 8px 10px", width: 136, verticalAlign: "bottom", position: "relative" }}
                  >
                    <div style={{ display: "flex", flexDirection: "column", gap: 4, alignItems: "center" }}>
                      <span
                        style={{
                          fontSize: fs.aux,
                          color: t.exists ? T.fg : T.mutedFg,
                          fontWeight: 500,
                          textAlign: "center",
                          lineHeight: 1.45,
                          maxWidth: 134,
                          cursor: "default",
                        }}
                      >
                        {t.agents.join("、")}
                      </span>
                      {!t.exists && <Badge>目录待创建</Badge>}
                    </div>

                    {/* 完整路径只在指向列头时用 tip 显示；最后一列右对齐避免被裁切 */}
                    {hoverDir === t.dir && (
                      <div
                        style={{
                          position: "absolute",
                          top: "100%",
                          marginTop: 2,
                          ...(ti === targets.length - 1
                            ? { right: 8 }
                            : { left: "50%", transform: "translateX(-50%)" }),
                          padding: "5px 9px",
                          background: "#0b0b0d",
                          color: "#e4e4e7",
                          fontFamily: T.mono,
                          fontSize: fs.badge,
                          fontWeight: 400,
                          lineHeight: 1.5,
                          borderRadius: 6,
                          whiteSpace: "nowrap",
                          boxShadow: "0 8px 24px rgba(0,0,0,.12)",
                          pointerEvents: "none",
                          zIndex: 20,
                        }}
                      >
                        {t.full}
                      </div>
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((k, ri) => (
                <tr key={k.name}>
                  <td
                    style={{
                      position: "sticky",
                      left: 0,
                      background: T.bg,
                      padding: "0 16px 0 0",
                      borderTop: "1px solid " + T.border,
                      height: 44,
                      zIndex: 1,
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
                      <span style={{ fontWeight: 500 }}>{k.name}</span>
                    </div>
                  </td>
                  {targets.map((t, ti) => {
                    const c = kindOf(k.name, t.dir);
                    const changed = changes.some((ch) => ch.skill === k.name && ch.dir === t.dir);
                    const open = menu?.skill === k.name && menu?.dir === t.dir;
                    const style = CELL_STYLE[c];
                    const note = actual[k.name]?.[t.dir]?.note;
                    return (
                      <td
                        key={t.dir}
                        style={{
                          borderTop: "1px solid " + T.border,
                          textAlign: "center",
                          padding: "6px 6px",
                          position: "relative",
                        }}
                      >
                        <button
                          onClick={() => onCellClick(k.name, t.dir)}
                          title={note ? `${CELL_TITLE[c]}\n${note}` : CELL_TITLE[c]}
                          style={{
                            width: 30,
                            height: 30,
                            borderRadius: 8,
                            display: "grid",
                            placeItems: "center",
                            cursor: "pointer",
                            background: style.bg,
                            border:
                              "1px " +
                              (changed ? "dashed " : "solid ") +
                              (changed && c === "none" ? T.primary : style.border),
                            boxShadow: changed ? "0 0 0 3px rgba(24,24,27,.06)" : undefined,
                          }}
                        >
                          {c === "symlink" && <Icon name="link" size={15} color={T.success} />}
                          {c === "copy" && <Icon name="copy" size={14} color={T.info} />}
                          {c === "diverged" && <Icon name="diverge" size={15} color={T.warning} />}
                          {c === "conflict" && <Icon name="alert" size={14} color={T.warning} />}
                          {c === "foreign" && <Icon name="unlink" size={14} color={T.mutedFg} />}
                        </button>

                        {open && (
                          <CellMenu
                            kind={c}
                            skill={k.name}
                            dir={t.dir}
                            alignRight={ti >= targets.length - 2}
                            // 靠近底部才向上弹，且上方得真有位置放得下菜单（约 5 行高）。
                            // 少了后半个条件，库里只有两三个 skill 时每一行都会向上弹，
                            // 菜单顶部会被滚动容器裁掉——分叉说明和置灰项直接看不见。
                            dropUp={ri >= rows.length - 3 && ri >= 5}
                            onSwitch={(mode) => {
                              setCell(k.name, t.dir, { mode });
                              setMenu(null);
                            }}
                            onRemove={() => {
                              setCell(k.name, t.dir, null);
                              setMenu(null);
                            }}
                            onOverwrite={() => {
                              setCell(k.name, t.dir, { mode: "copy" });
                              setMenu(null);
                            }}
                            onClose={() => setMenu(null)}
                          />
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>

          <div
            style={{
              display: "flex",
              gap: 18,
              marginTop: 20,
              fontSize: fs.badge,
              color: T.mutedFg,
              alignItems: "center",
              flexWrap: "wrap",
            }}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
              <Icon name="link" size={13} color={T.success} /> 软链接：指向仓库，仓库更新即时生效
            </span>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
              <Icon name="copy" size={13} color={T.info} /> 复制：独立副本，可随项目提交
            </span>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
              <Icon name="diverge" size={13} color={T.warning} /> 副本已分叉：与仓库不一致，不能切换方式
            </span>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
              <span style={{ width: 13, height: 13, border: "1px solid " + T.border, borderRadius: 4 }} />
              未安装
            </span>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
              <Icon name="alert" size={13} color={T.warning} /> 冲突：目录已被同名真实目录占用
            </span>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
              <Icon name="unlink" size={13} color={T.mutedFg} /> 外部链接：指向库外或已失效，可接管
            </span>
          </div>
        </div>

        {changes.length > 0 && (
          <div
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              bottom: 0,
              display: "flex",
              alignItems: "center",
              gap: 12,
              padding: "14px 24px",
              background: T.bg,
              borderTop: "1px solid " + T.border,
              boxShadow: "0 -8px 24px rgba(0,0,0,.06)",
              zIndex: 30,
            }}
          >
            <span style={{ fontSize: fs.body, display: "inline-flex", gap: 8, alignItems: "center" }}>
              待应用：
              {counts.install > 0 && <strong style={{ color: T.success }}>+{counts.install} 安装</strong>}
              {counts.switch > 0 && <strong style={{ color: T.info }}>⇄{counts.switch} 改方式</strong>}
              {counts.overwrite > 0 && <strong style={{ color: T.warning }}>↻{counts.overwrite} 覆盖</strong>}
              {counts.remove > 0 && <strong style={{ color: T.destructive }}>−{counts.remove} 移除</strong>}
            </span>
            <div style={{ flex: 1 }} />
            <Btn onClick={() => setDraft(null)} disabled={applying}>
              重置
            </Btn>
            <Btn variant="primary" onClick={apply} disabled={applying}>
              {applying ? <Spinner color={T.primaryFg} /> : <Icon name="link" size={15} color={T.primaryFg} />}
              {applying ? "应用中…" : "应用变更"}
            </Btn>
          </div>
        )}
      </div>
    </AppShell>
  );
}
