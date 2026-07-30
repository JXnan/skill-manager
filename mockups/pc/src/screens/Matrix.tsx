import { useState } from "react";
import { AppShell } from "../components/AppShell";
import {
  Badge,
  Btn,
  Dialog,
  EmptyState,
  Icon,
  Path,
  Skeleton,
  Spinner,
  T,
  TopProgress,
  fs,
} from "../components/ui";
import { useNav } from "../nav";
import { useScreenState } from "../state-switcher";
import {
  conflicts,
  copyInstalls,
  divergedCopies,
  globalTargets,
  projectInstalls,
  projectTargets,
  projects,
  storeSkills,
} from "../data";

/** 安装方式：软链接指向仓库，复制则是独立副本 */
type InstallMode = "symlink" | "copy";
type Install = { mode: InstallMode; diverged?: boolean };
/** skill 名 → 目标目录 → 安装记录（不存在即未安装） */
type Draft = Record<string, Record<string, Install>>;
type CellKind = "none" | "symlink" | "copy" | "diverged" | "conflict";
type Change = {
  skill: string;
  dir: string;
  op: "install" | "remove" | "switch";
  mode?: InstallMode;
};

const CELL_STYLE: Record<CellKind, { bg: string; border: string }> = {
  none: { bg: "transparent", border: T.border },
  symlink: { bg: "#f0fdf4", border: "#bbf7d0" },
  copy: { bg: "#eff6ff", border: "#bfdbfe" },
  diverged: { bg: "#fffbeb", border: "#fde68a" },
  conflict: { bg: "#fffbeb", border: "#fde68a" },
};

const CELL_TITLE: Record<CellKind, string> = {
  none: "点击安装到这里",
  symlink: "软链接安装 · 点击可切换方式或移除",
  copy: "复制安装 · 点击可切换方式或移除",
  diverged: "复制安装，但两边内容已不一致 · 点击查看可用操作",
  conflict: "该目录下已存在同名真实目录，点击去散落页迁移它",
};

/** 已安装格子的操作菜单 */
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
      <Icon
        name={icon}
        size={14}
        color={danger ? T.destructive : T.mutedFg}
        style={{ marginTop: 1 }}
      />
      <span style={{ minWidth: 0 }}>
        {label}
        {desc && (
          <div style={{ fontSize: fs.badge, color: T.mutedFg, marginTop: 1, lineHeight: 1.5 }}>
            {desc}
          </div>
        )}
      </span>
    </button>
  );

  return (
    <>
      {/* 点击别处关闭 */}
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
          <Item
            icon="copy"
            label="改为复制"
            desc="在目标目录留一份独立副本"
            onClick={() => onSwitch("copy")}
          />
        )}
        {kind === "copy" && (
          <Item
            icon="link"
            label="改为软链接"
            desc="删除副本，改为指向仓库"
            onClick={() => onSwitch("symlink")}
          />
        )}
        {kind === "diverged" && (
          <>
            <Item icon="link" label="改为软链接" desc="需先消除差异" disabled />
            <Item
              icon="swap"
              label="用仓库版本覆盖本地"
              desc="丢弃本地改动，重新复制一份"
              onClick={onOverwrite}
            />
          </>
        )}
        <Item icon="unlink" label="从此处移除" danger onClick={onRemove} />
      </div>
    </>
  );
}

export default function Matrix() {
  const nav = useNav();
  const s = useScreenState();

  const [scope, setScope] = useState<string>("全局");
  const [scopeOpen, setScopeOpen] = useState(false);
  // 列头只显示 agent 名，鼠标指向时才用 tip 显示目录路径
  const [hoverDir, setHoverDir] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);
  const [result, setResult] = useState<null | { ok: string[]; fail: { t: string; why: string }[] }>(
    null
  );

  const isGlobal = scope === "全局";
  const targets = isGlobal ? globalTargets : projectTargets;

  // 新装一格时使用的安装方式
  const [defaultMode, setDefaultMode] = useState<InstallMode>("symlink");
  // 已安装的格子点击后展开的操作菜单
  const [menu, setMenu] = useState<{ skill: string; dir: string } | null>(null);

  // 初始态：由既有安装记录推导每格的安装方式与是否分叉
  const buildInitial = (sc: string): Draft =>
    Object.fromEntries(
      storeSkills.map((k) => {
        const entry: Record<string, Install> = {};
        if (sc === "全局") {
          k.links.forEach((d) => {
            const isCopy = (copyInstalls[k.name] ?? []).includes(d);
            entry[d] = {
              mode: isCopy ? "copy" : "symlink",
              diverged: isCopy && (divergedCopies[k.name] ?? []).includes(d),
            };
          });
        } else {
          (projectInstalls[k.name] ?? []).forEach((i) => {
            entry[i.dir] = { mode: i.mode, diverged: i.diverged };
          });
        }
        return [k.name, entry];
      })
    );

  const initial = buildInitial(scope);
  const [draft, setDraft] = useState<Draft>(() => buildInitial("全局"));

  const kindOf = (skill: string, dir: string): CellKind => {
    // 冲突只在全局目录上有记录
    if (isGlobal && (conflicts[skill] ?? []).includes(dir)) return "conflict";
    const inst = draft[skill]?.[dir];
    if (!inst) return "none";
    if (inst.mode === "copy") return inst.diverged ? "diverged" : "copy";
    return "symlink";
  };

  const setCell = (skill: string, dir: string, inst: Install | null) =>
    setDraft((m) => {
      const row = { ...(m[skill] ?? {}) };
      if (inst) row[dir] = inst;
      else delete row[dir];
      return { ...m, [skill]: row };
    });

  const onCellClick = (skill: string, dir: string) => {
    const kind = kindOf(skill, dir);
    // 冲突格不能安装，点击引导到散落页去迁移占位的实体
    if (kind === "conflict") {
      nav.push("散落 skill");
      return;
    }
    // 空格直接按当前默认方式装上；已装的格子展开菜单（切换方式 / 移除）
    if (kind === "none") setCell(skill, dir, { mode: defaultMode });
    else setMenu({ skill, dir });
  };

  // 与初始态比较得出待提交的变更（装 / 卸 / 改方式）
  const changes: Change[] = [];
  storeSkills.forEach((k) => {
    const before = initial[k.name] ?? {};
    const after = draft[k.name] ?? {};
    new Set([...Object.keys(before), ...Object.keys(after)]).forEach((d) => {
      const b = before[d];
      const a = after[d];
      if (!b && a) changes.push({ skill: k.name, dir: d, op: "install", mode: a.mode });
      else if (b && !a) changes.push({ skill: k.name, dir: d, op: "remove" });
      else if (b && a && b.mode !== a.mode)
        changes.push({ skill: k.name, dir: d, op: "switch", mode: a.mode });
    });
  });
  const installCount = changes.filter((c) => c.op === "install").length;
  const removeCount = changes.filter((c) => c.op === "remove").length;
  const switchCount = changes.filter((c) => c.op === "switch").length;

  const opLabel = (c: Change) =>
    c.op === "remove"
      ? "移除"
      : c.op === "install"
      ? c.mode === "copy"
        ? "复制安装"
        : "软链接安装"
      : c.mode === "copy"
      ? "改为复制"
      : "改为软链接";

  // 失败项由真实数据推导：往尚不存在的目标目录里装会因无权创建而失败
  const willFail = (c: Change) =>
    c.op === "install" && !targets.find((t) => t.dir === c.dir)?.exists;

  const apply = () => {
    setApplying(true);
    setTimeout(() => {
      setApplying(false);
      setResult({
        ok: changes
          .filter((c) => !willFail(c))
          .map((c) => `${opLabel(c)} ${c.skill} → ${c.dir}`),
        fail: changes.filter(willFail).map((c) => ({
          t: `${c.skill} → ${c.dir}`,
          why: "目标目录尚不存在，创建失败：EACCES permission denied",
        })),
      });
    }, 900);
  };

  /* ---------------- 非正常态 ---------------- */
  if (s.is("库为空"))
    return (
      <AppShell active="链接矩阵" title="链接矩阵">
        <EmptyState
          icon="grid"
          title="仓库里还没有 skill"
          desc="矩阵展示的是「仓库中的 skill」与「各 agent 目录」的链接关系。先入库至少一个 skill。"
          actions={
            <Btn variant="primary" onClick={() => nav.push("发现")}>
              <Icon name="search" size={15} color={T.primaryFg} />
              去发现页搜索
            </Btn>
          }
        />
      </AppShell>
    );

  if (s.is("无可用目标"))
    return (
      <AppShell active="链接矩阵" title="链接矩阵">
        <EmptyState
          icon="folder"
          title="没有检测到可用的目标目录"
          desc={
            <>
              本机未发现任何已安装 agent 的 skill 目录（如 <Path size={fs.body}>~/.claude/skills</Path>、
              <Path size={fs.body}>~/.codex/skills</Path>）。装好 agent 后回到这里，或登记一个项目按项目作用域配置。
            </>
          }
          actions={
            <>
              <Btn variant="primary">
                <Icon name="refresh" size={15} color={T.primaryFg} />
                重新检测
              </Btn>
              <Btn onClick={() => nav.push("设置")}>
                <Icon name="folder" size={15} />
                登记项目目录
              </Btn>
            </>
          }
        />
      </AppShell>
    );

  if (s.is("加载中"))
    return (
      <AppShell active="链接矩阵" title="链接矩阵">
        <div style={{ flex: 1, padding: 24, display: "flex", flexDirection: "column", gap: 16 }}>
          <div style={{ display: "flex", gap: 12 }}>
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} w={110} h={42} r={8} />
            ))}
          </div>
          {Array.from({ length: 9 }).map((_, i) => (
            <div key={i} style={{ display: "flex", gap: 12, alignItems: "center" }}>
              <Skeleton w={180} />
              <div style={{ flex: 1 }} />
              {Array.from({ length: 6 }).map((_, j) => (
                <Skeleton key={j} w={110} h={22} r={6} />
              ))}
            </div>
          ))}
        </div>
      </AppShell>
    );

  /* ---------------- 正常态 ---------------- */
  return (
    <AppShell
      active="链接矩阵"
      title="链接矩阵"
      subtitle="点空格安装，点已装的格子切换方式或移除"
      actions={
        <>
          {/* 新装时使用的安装方式 */}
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

          {/* 作用域切换器 */}
          <div style={{ position: "relative" }}>
            <Btn onClick={() => setScopeOpen((v) => !v)}>
              <Icon name="folder" size={15} />
              作用域：{scope === "全局" ? "全局" : scope.split("/").pop()}
              <Icon name="chevronDown" size={14} />
            </Btn>
            {scopeOpen && (
              <div
                style={{
                  position: "absolute",
                  top: "calc(100% + 6px)",
                  right: 0,
                  width: 300,
                  background: T.bg,
                  border: "1px solid " + T.border,
                  borderRadius: T.rBtn,
                  boxShadow: "0 8px 24px rgba(0,0,0,.12)",
                  padding: 4,
                  zIndex: 40,
                }}
              >
                {["全局", ...projects].map((p) => (
                  <button
                    key={p}
                    onClick={() => {
                      setScope(p);
                      setScopeOpen(false);
                      setMenu(null);
                      setDraft(buildInitial(p));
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
                    <Icon name={p === "全局" ? "grid" : "folder"} size={14} color={T.mutedFg} />
                    <span
                      style={{
                        fontFamily: p === "全局" ? undefined : T.mono,
                        fontSize: p === "全局" ? fs.body : fs.aux,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {p}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <Btn onClick={() => nav.push("设置")}>管理项目</Btn>
        </>
      }
      overlay={
        <>
          {applying && <TopProgress />}
          {result && (
            <Dialog
              title="变更结果"
              desc={`${result.ok.length} 项成功${result.fail.length ? `，${result.fail.length} 项失败` : ""}`}
              width={560}
              onClose={() => {
                setResult(null);
                setDraft(initial);
              }}
              footer={
                <Btn
                  variant="primary"
                  onClick={() => {
                    setResult(null);
                    setDraft(initial);
                  }}
                >
                  知道了
                </Btn>
              }
            >
              <div style={{ border: "1px solid " + T.border, borderRadius: T.rBtn, overflow: "hidden" }}>
                {result.ok.map((t) => (
                  <div
                    key={t}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      padding: "9px 12px",
                      borderBottom: "1px solid " + T.border,
                    }}
                  >
                    <Icon name="check" size={14} color={T.success} />
                    <span style={{ fontSize: fs.aux, fontFamily: T.mono }}>{t}</span>
                  </div>
                ))}
                {result.fail.map((f) => (
                  <div
                    key={f.t}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      padding: "9px 12px",
                      background: "#fffbeb",
                    }}
                  >
                    <Icon name="alert" size={14} color={T.warning} />
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontSize: fs.aux, fontFamily: T.mono }}>{f.t}</div>
                      <div style={{ fontSize: fs.badge, color: "#b45309" }}>{f.why}</div>
                    </div>
                    <Btn size="sm" onClick={() => setResult(null)}>
                      <Icon name="refresh" size={13} />
                      重试
                    </Btn>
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
            <span style={{ fontSize: fs.aux, color: T.mutedFg }}>项目作用域，软链接创建在</span>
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
                  <span style={{ fontSize: fs.aux, color: T.mutedFg, fontWeight: 500 }}>
                    skill / Agent
                  </span>
                </th>
                {targets.map((t, ti) => (
                  <th
                    key={t.dir}
                    onMouseEnter={() => setHoverDir(t.dir)}
                    onMouseLeave={() => setHoverDir(null)}
                    style={{
                      padding: "0 8px 10px",
                      width: 136,
                      verticalAlign: "bottom",
                      position: "relative",
                    }}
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

                    {/* 目录路径 tip：只在鼠标指向列头时出现。最后一列右对齐，
                        避免气泡溢出到横向滚动容器之外被裁切。 */}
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
                        {isGlobal ? t.dir : `${scope}/${t.dir}`}
                      </div>
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {storeSkills.map((k) => (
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
                      {k.hasUpdate && <Badge tone="warning">有更新</Badge>}
                    </div>
                  </td>
                  {targets.map((t, ti) => {
                    const c = kindOf(k.name, t.dir);
                    const changed = changes.some((ch) => ch.skill === k.name && ch.dir === t.dir);
                    const open = menu?.skill === k.name && menu?.dir === t.dir;
                    const style = CELL_STYLE[c];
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
                          title={CELL_TITLE[c]}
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
                        </button>

                        {/* 已安装格子的操作菜单：切换方式 / 移除 */}
                        {open && (
                          <CellMenu
                            kind={c}
                            skill={k.name}
                            dir={t.dir}
                            alignRight={ti >= targets.length - 2}
                            dropUp={storeSkills.indexOf(k) >= storeSkills.length - 3}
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
              <span
                style={{ width: 13, height: 13, border: "1px solid " + T.border, borderRadius: 4 }}
              />
              未安装
            </span>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
              <Icon name="alert" size={13} color={T.warning} /> 冲突：目录已被同名真实目录占用
            </span>
          </div>
        </div>

        {/* 待提交变更行动条 */}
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
              {installCount > 0 && (
                <strong style={{ color: T.success }}>+{installCount} 安装</strong>
              )}
              {switchCount > 0 && <strong style={{ color: T.info }}>⇄{switchCount} 改方式</strong>}
              {removeCount > 0 && (
                <strong style={{ color: T.destructive }}>−{removeCount} 移除</strong>
              )}
            </span>
            <div style={{ flex: 1 }} />
            <Btn onClick={() => setDraft(initial)} disabled={applying}>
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
