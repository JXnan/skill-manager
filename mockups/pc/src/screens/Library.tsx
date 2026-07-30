import { useState } from "react";
import { AppShell } from "../components/AppShell";
import {
  Badge,
  Btn,
  Dialog,
  EmptyState,
  Icon,
  LogDrawer,
  Path,
  Skeleton,
  Spinner,
  T,
  TopProgress,
  fs,
} from "../components/ui";
import { useNav } from "../nav";
import { useScreenState } from "../state-switcher";
import { STORE_PATH, scattered, storeSkills } from "../data";

export default function Library() {
  const nav = useNav();
  const s = useScreenState();

  const [selected, setSelected] = useState(storeSkills[1].name);
  const [bannerOpen, setBannerOpen] = useState(true);
  const [links, setLinks] = useState<Record<string, string[]>>(
    Object.fromEntries(storeSkills.map((k) => [k.name, k.links]))
  );
  const [deleting, setDeleting] = useState<string | null>(null);
  const [alsoUnlink, setAlsoUnlink] = useState(true);
  const [updating, setUpdating] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const [logLines, setLogLines] = useState<string[]>([]);

  // 行内「单独更新」的进行中状态与已更新过的 skill
  const [rowBusy, setRowBusy] = useState<string | null>(null);
  const [freshened, setFreshened] = useState<string[]>([]);


  const cur = storeSkills.find((k) => k.name === selected)!;
  const curLinks = links[selected] ?? [];
  const updatable = storeSkills.filter((k) => k.hasUpdate && !freshened.includes(k.name)).length;

  const runBatchUpdate = () => {
    setUpdating(true);
    setLogOpen(true);
    setLogLines(["$ npx skills add alchaincyf/darwin-skill --skill darwin-skill -a cline -y"]);
    const script = [
      "  ↳ 暂存目录 /var/folders/…/skill-manager/staging/8f2a",
      "✓ darwin-skill 已更新  7c7b790 → a41d3c8",
      "$ npx skills add borghei/claude-skills --skill product-designer -a cline -y",
      "✓ product-designer 已更新  fe3fbea → 9b02f77",
      "  其余 8 个 skill 的 computedHash 未变化，跳过",
      "✓ 完成：2 个已更新，8 个无更新",
    ];
    script.forEach((line, i) =>
      setTimeout(() => {
        setLogLines((l) => [...l, line]);
        if (i === script.length - 1) setUpdating(false);
      }, (i + 1) * 460)
    );
  };

  // 单独更新一个 skill：暂存目录重装 → 比对 computedHash → 有变化才替换实体
  const runSingleUpdate = (name: string) => {
    const k = storeSkills.find((x) => x.name === name)!;
    const stale = !!k.hasUpdate && !freshened.includes(name);
    setRowBusy(name);
    setLogOpen(true);
    setLogLines([
      k.source
        ? `$ npx skills add ${k.source} --skill ${name} -a cline -y`
        : `$ 本地迁移入库的 skill，无远端来源，跳过获取`,
      "  ↳ 暂存目录 /var/folders/…/skill-manager/staging/3d71",
    ]);
    const script = stale
      ? [
          `  ↳ 新 computedHash 与仓库记录不同`,
          `  ↳ 原子替换 ~/.skills-store/${name}（软链接指向不变，各 agent 自动生效）`,
          `✓ ${name} 已更新  ${k.hash} → a41d3c8`,
        ]
      : [`  ↳ computedHash 与仓库记录一致`, `✓ ${name} 已是最新，无需更新`];
    script.forEach((line, i) =>
      setTimeout(() => {
        setLogLines((l) => [...l, line]);
        if (i === script.length - 1) {
          setRowBusy(null);
          if (stale) setFreshened((v) => [...v, name]);
        }
      }, (i + 1) * 480)
    );
  };

  const doDelete = () => {
    setDeleting(null);
    if (alsoUnlink) setLinks((m) => ({ ...m, [deleting!]: [] }));
  };

  /* ---------------- 非正常态 ---------------- */
  if (s.is("库未初始化"))
    return (
      <AppShell active="仓库" title="仓库">
        <EmptyState
          icon="folder"
          title="仓库尚未初始化"
          desc={
            <>
              还没有集中存放 skill 实体的仓库目录。创建后，所有入库的 skill 都会存放在这里，
              再以软链接的方式装到各 agent 目录。
            </>
          }
          actions={
            <>
              <Btn variant="primary">
                <Icon name="plus" size={15} color={T.primaryFg} />
                创建 {STORE_PATH}
              </Btn>
              <Btn onClick={() => nav.push("设置")}>改用其他路径…</Btn>
            </>
          }
        />
      </AppShell>
    );

  if (s.is("扫描失败"))
    return (
      <AppShell active="仓库" title="仓库">
        <EmptyState
          icon="alert"
          tone="danger"
          title="无法读取仓库目录"
          desc={
            <>
              <Path size={fs.body}>{STORE_PATH}</Path> 存在但没有读取权限
              （EACCES: permission denied）。请检查目录权限，或在设置中改用其他路径。
            </>
          }
          actions={
            <>
              <Btn variant="primary">
                <Icon name="refresh" size={15} color={T.primaryFg} />
                重试
              </Btn>
              <Btn onClick={() => nav.push("设置")}>打开设置</Btn>
            </>
          }
        />
      </AppShell>
    );

  if (s.is("空库"))
    return (
      <AppShell
        active="仓库"
        title="仓库"
        subtitle={<Path>{STORE_PATH}</Path>}
        actions={
          <Btn variant="primary" onClick={() => nav.push("发现")}>
            <Icon name="plus" size={15} color={T.primaryFg} />
            添加 skill
          </Btn>
        }
      >
        <EmptyState
          title="仓库还是空的"
          desc="去「发现」搜索并入库第一个 skill，或把散落在各 agent 目录下的现有 skill 迁移进来。"
          actions={
            <>
              <Btn variant="primary" onClick={() => nav.push("发现")}>
                <Icon name="search" size={15} color={T.primaryFg} />
                去发现页搜索
              </Btn>
              <Btn onClick={() => nav.push("散落 skill")}>
                迁移已有的 {scattered.length} 个 skill
              </Btn>
            </>
          }
        />
      </AppShell>
    );

  if (s.is("加载中"))
    return (
      <AppShell active="仓库" title="仓库" subtitle={<Path>{STORE_PATH}</Path>}>
        <div style={{ flex: 1, padding: 24, display: "flex", flexDirection: "column", gap: 14 }}>
          <Skeleton h={36} />
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} style={{ display: "flex", gap: 16, alignItems: "center" }}>
              <Skeleton w={160} />
              <Skeleton w="40%" />
              <div style={{ flex: 1 }} />
              <Skeleton w={90} />
            </div>
          ))}
        </div>
      </AppShell>
    );

  /* ---------------- 正常态 ---------------- */
  return (
    <AppShell
      active="仓库"
      title="仓库"
      subtitle={
        <>
          <Path>{STORE_PATH}</Path>
          <span style={{ margin: "0 8px", color: T.border }}>·</span>
          {storeSkills.length} 个 skill
          {updatable > 0 && (
            <>
              <span style={{ margin: "0 8px", color: T.border }}>·</span>
              <span style={{ color: T.warning }}>{updatable} 个有更新</span>
            </>
          )}
        </>
      }
      actions={
        <>
          <Btn onClick={runBatchUpdate} disabled={updating}>
            {updating ? <Spinner /> : <Icon name="refresh" size={15} />}
            {updating ? "更新中…" : "批量更新"}
          </Btn>
          <Btn variant="primary" onClick={() => nav.push("发现")}>
            <Icon name="plus" size={15} color={T.primaryFg} />
            添加 skill
          </Btn>
        </>
      }
      overlay={
        <>
          {updating && <TopProgress />}
          {logOpen && (
            <LogDrawer lines={logLines} running={updating} onClose={() => setLogOpen(false)} />
          )}
          {deleting && (
            <Dialog
              title={`从仓库删除 ${deleting}？`}
              desc={
                (links[deleting] ?? []).length > 0
                  ? "删除会移除仓库中的实体文件。以下位置仍有软链接指向它，不一并清理会变成失效链接。"
                  : "删除会移除仓库中的实体文件。当前没有任何 agent 目录链接到它，可以安全删除。"
              }
              onClose={() => setDeleting(null)}
              footer={
                <>
                  <Btn onClick={() => setDeleting(null)}>取消</Btn>
                  <Btn variant="danger" onClick={doDelete}>
                    <Icon name="trash" size={15} color={T.destructive} />
                    删除
                  </Btn>
                </>
              }
            >
              <div
                style={{
                  border: "1px solid " + T.border,
                  borderRadius: T.rBtn,
                  overflow: "hidden",
                }}
              >
                {(links[deleting] ?? []).map((d) => (
                  <div
                    key={d}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      padding: "9px 12px",
                      borderBottom: "1px solid " + T.border,
                    }}
                  >
                    <Icon name="link" size={14} color={T.mutedFg} />
                    <Path size={fs.body}>
                      {d}/{deleting}
                    </Path>
                  </div>
                ))}
                {(links[deleting] ?? []).length === 0 && (
                  <div style={{ padding: "9px 12px", fontSize: fs.aux, color: T.mutedFg }}>
                    没有任何软链接指向它
                  </div>
                )}
              </div>
              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  marginTop: 12,
                  fontSize: fs.body,
                  cursor: "pointer",
                }}
              >
                <input
                  type="checkbox"
                  checked={alsoUnlink}
                  onChange={(e) => setAlsoUnlink(e.target.checked)}
                />
                同时移除上述 {(links[deleting] ?? []).length} 个软链接
              </label>
            </Dialog>
          )}
        </>
      }
    >
      {/* 左：列表 */}
      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
        {bannerOpen && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              margin: "16px 24px 0",
              padding: "10px 12px",
              background: "#fffbeb",
              border: "1px solid #fde68a",
              borderRadius: T.rBtn,
            }}
          >
            <Icon name="alert" size={16} color="#b45309" />
            <span style={{ fontSize: fs.body, color: "#78350f" }}>
              检测到 {scattered.length} 个未纳管的 skill 实体散落在 2 个 agent 目录下
            </span>
            <div style={{ flex: 1 }} />
            <Btn size="sm" onClick={() => nav.push("散落 skill")}>
              去查看
            </Btn>
            <button
              onClick={() => setBannerOpen(false)}
              style={{ background: "none", border: "none", cursor: "pointer", padding: 2 }}
              title="不再提示"
            >
              <Icon name="x" size={14} color="#b45309" />
            </button>
          </div>
        )}

        <div style={{ flex: 1, overflowY: "auto", padding: "16px 24px 24px" }}>
          <table
            style={{
              width: "100%",
              tableLayout: "fixed",
              borderCollapse: "collapse",
              fontSize: fs.body,
            }}
          >
            <thead>
              <tr style={{ textAlign: "left", color: T.mutedFg, fontSize: fs.aux }}>
                <th style={{ fontWeight: 500, padding: "0 8px 8px 0" }}>名称</th>
                <th style={{ fontWeight: 500, padding: "0 8px 8px", width: 190 }}>来源</th>
                <th style={{ fontWeight: 500, padding: "0 8px 8px", width: 92, whiteSpace: "nowrap" }}>
                  更新时间
                </th>
                <th
                  style={{
                    fontWeight: 500,
                    padding: "0 0 8px 8px",
                    textAlign: "right",
                    width: 84,
                    whiteSpace: "nowrap",
                  }}
                >
                  已链目标
                </th>
              </tr>
            </thead>
            <tbody>
              {storeSkills.map((k) => {
                const on = k.name === selected;
                const stale = !!k.hasUpdate && !freshened.includes(k.name);
                return (
                  <tr
                    key={k.name}
                    onClick={() => setSelected(k.name)}
                    style={{
                      cursor: "pointer",
                      background: on ? T.muted : undefined,
                      borderTop: "1px solid " + T.border,
                    }}
                  >
                    <td
                      style={{
                        padding: "10px 8px 10px 8px",
                        overflow: "hidden",
                        borderRadius: on ? "8px 0 0 8px" : 0,
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 7,
                          overflow: "hidden",
                        }}
                      >
                        <span
                          style={{
                            fontWeight: 500,
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                          title={k.name}
                        >
                          {k.name}
                        </span>
                        {stale && <Badge tone="warning">有更新</Badge>}
                        {freshened.includes(k.name) && <Badge tone="success">已更新</Badge>}
                        {k.source === null && <Badge tone="outline">本地</Badge>}
                      </div>
                      <div
                        style={{
                          fontSize: fs.aux,
                          color: T.mutedFg,
                          marginTop: 2,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                        title={k.desc}
                      >
                        {k.desc}
                      </div>
                    </td>
                    <td style={{ padding: "10px 8px" }}>
                      <div
                        style={{
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                        title={k.source ?? undefined}
                      >
                        <Path>{k.source ?? "—"}</Path>
                      </div>
                    </td>
                    <td
                      style={{
                        padding: "10px 8px",
                        color: T.mutedFg,
                        fontSize: fs.aux,
                        whiteSpace: "nowrap",
                      }}
                    >
                      {k.updatedAt}
                    </td>
                    <td
                      style={{
                        padding: "10px 8px 10px 8px",
                        textAlign: "right",
                        whiteSpace: "nowrap",
                        borderRadius: on ? "0 8px 8px 0" : 0,
                      }}
                    >
                      {(links[k.name] ?? []).length > 0 ? (
                        <Badge tone="success">
                          <Icon name="link" size={11} color={T.success} />
                          {(links[k.name] ?? []).length}
                        </Badge>
                      ) : (
                        <Badge>未链接</Badge>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* 右：详情面板 */}
      <aside
        style={{
          width: 340,
          flexShrink: 0,
          borderLeft: "1px solid " + T.border,
          display: "flex",
          flexDirection: "column",
          overflowY: "auto",
        }}
      >
        <div style={{ padding: "20px 20px 16px", borderBottom: "1px solid " + T.border }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ fontSize: fs.section, fontWeight: 600 }}>{cur.name}</span>
            {cur.hasUpdate && !freshened.includes(cur.name) && <Badge tone="warning">有更新</Badge>}
            {freshened.includes(cur.name) && <Badge tone="success">已是最新</Badge>}
          </div>
          <div style={{ fontSize: fs.aux, color: T.mutedFg, marginTop: 6, lineHeight: 1.6 }}>
            {cur.desc}
          </div>
        </div>

        <div style={{ padding: "16px 20px", borderBottom: "1px solid " + T.border }}>
          {[
            ["来源", cur.source ?? "本地迁移入库"],
            ["实体路径", `${STORE_PATH}/${cur.name}`],
            ["内容哈希", cur.hash],
            ["更新时间", cur.updatedAt],
          ].map(([label, value]) => (
            <div key={label} style={{ display: "flex", gap: 12, padding: "4px 0" }}>
              <span style={{ width: 68, flexShrink: 0, fontSize: fs.aux, color: T.mutedFg }}>
                {label}
              </span>
              <span
                style={{
                  fontFamily: T.mono,
                  fontSize: fs.aux,
                  wordBreak: "break-all",
                  color: T.fg,
                }}
              >
                {value}
              </span>
            </div>
          ))}
          {cur.source && (
            <a
              href={`https://github.com/${cur.source}`}
              target="_blank"
              rel="noreferrer"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 5,
                marginTop: 8,
                fontSize: fs.aux,
                color: T.fg,
                textDecoration: "none",
              }}
            >
              <Icon name="external" size={13} />
              在 GitHub 上查看
            </a>
          )}
        </div>

        <div style={{ padding: "16px 20px", flex: 1 }}>
          <div style={{ fontSize: fs.aux, color: T.mutedFg, marginBottom: 8 }}>
            当前链接位置（{curLinks.length}）
          </div>
          {curLinks.length === 0 && (
            <div
              style={{
                border: "1px dashed " + T.border,
                borderRadius: T.rBtn,
                padding: "14px 12px",
                textAlign: "center",
              }}
            >
              <div style={{ fontSize: fs.aux, color: T.mutedFg, marginBottom: 8 }}>
                尚未链接到任何 agent，当前不会生效
              </div>
              <Btn size="sm" variant="primary" onClick={() => nav.push("链接矩阵")}>
                去矩阵配置
              </Btn>
            </div>
          )}
          {curLinks.map((d) => (
            <div
              key={d}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                padding: "7px 0",
                borderBottom: "1px solid " + T.border,
              }}
            >
              <span
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: 999,
                  background: T.success,
                  flexShrink: 0,
                }}
              />
              <Path size={fs.aux}>{d}</Path>
              <div style={{ flex: 1 }} />
              <Btn
                size="sm"
                variant="ghost"
                title="断开此处软链接"
                onClick={() =>
                  setLinks((m) => ({ ...m, [selected]: (m[selected] ?? []).filter((x) => x !== d) }))
                }
              >
                <Icon name="unlink" size={14} />
              </Btn>
            </div>
          ))}
        </div>

        <div
          style={{
            display: "flex",
            gap: 8,
            padding: 16,
            borderTop: "1px solid " + T.border,
          }}
        >
          <Btn
            style={{ flex: 1, justifyContent: "center" }}
            disabled={rowBusy === cur.name || updating}
            onClick={() => runSingleUpdate(cur.name)}
          >
            {rowBusy === cur.name ? <Spinner /> : <Icon name="refresh" size={15} />}
            {rowBusy === cur.name ? "更新中…" : "检查更新"}
          </Btn>
          <Btn variant="danger" onClick={() => setDeleting(cur.name)}>
            <Icon name="trash" size={15} color={T.destructive} />
            从库删除
          </Btn>
        </div>
      </aside>
    </AppShell>
  );
}
