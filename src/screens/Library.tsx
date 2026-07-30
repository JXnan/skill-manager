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
import { openUrl } from "@tauri-apps/plugin-opener";
import { api, errMsg, type BackRef, type LibrarySkill } from "../lib/api";
import { useAppData, useAsync, useLog, useNav, useToast } from "../lib/shell";

export default function Library() {
  const { go } = useNav();
  const { boot, counts, refresh } = useAppData();
  const log = useLog();
  const { say } = useToast();

  const skills = useAsync<LibrarySkill[]>(() => api.listStoreSkills(), []);
  const [selected, setSelected] = useState<string | null>(null);
  const [bannerOpen, setBannerOpen] = useState(true);
  const [updating, setUpdating] = useState(false);
  const [rowBusy, setRowBusy] = useState<string | null>(null);
  /** 检查过更新的结果：true=刚更新过，false=已是最新 */
  const [checked, setChecked] = useState<Record<string, boolean>>({});

  const [deleting, setDeleting] = useState<string | null>(null);
  const [backrefs, setBackrefs] = useState<BackRef[] | null>(null);
  const [alsoUnlink, setAlsoUnlink] = useState(true);

  const list = skills.data ?? [];
  const cur = list.find((k) => k.name === selected) ?? list[0] ?? null;

  const reloadAll = () => {
    skills.reload();
    refresh();
  };

  const runUpdate = async (name: string) => {
    setRowBusy(name);
    log.start(`检查 ${name} 的更新…`);
    try {
      const r = await api.updateSkill(name);
      setChecked((c) => ({ ...c, [name]: r.changed }));
      say(r.changed ? `${name} ${r.message}` : `${name} 已是最新，无需更新`);
      if (r.changed) reloadAll();
    } catch (e) {
      log.push(`✗ ${errMsg(e)}`);
      say(errMsg(e), "err");
    } finally {
      setRowBusy(null);
      log.finish();
    }
  };

  const runBatchUpdate = async () => {
    setUpdating(true);
    log.start("批量检查更新…");
    try {
      const rs = await api.updateAll();
      setChecked(Object.fromEntries(rs.map((r) => [r.name, r.changed])));
      const n = rs.filter((r) => r.changed).length;
      say(`完成：${n} 个已更新，${rs.length - n} 个无更新`);
      if (n > 0) reloadAll();
    } catch (e) {
      log.push(`✗ ${errMsg(e)}`);
      say(errMsg(e), "err");
    } finally {
      setUpdating(false);
      log.finish();
    }
  };

  // 删除前先问清楚谁在引用它——直接删会在各 agent 目录里留下一堆失效链接
  const askDelete = async (name: string) => {
    setDeleting(name);
    setBackrefs(null);
    setAlsoUnlink(true);
    try {
      setBackrefs(await api.listBackrefs(name));
    } catch (e) {
      say(errMsg(e), "err");
      setBackrefs([]);
    }
  };

  const doDelete = async () => {
    const name = deleting!;
    setDeleting(null);
    try {
      await api.deleteSkill(name, alsoUnlink);
      say(`已从仓库删除 ${name}`);
      setSelected(null);
      reloadAll();
    } catch (e) {
      say(errMsg(e), "err");
    }
  };

  /* ---------------- 非正常态 ---------------- */

  if (boot && !boot.storeExists)
    return (
      <AppShell title="仓库">
        <EmptyState
          icon="folder"
          title="仓库尚未初始化"
          desc={
            <>
              还没有集中存放 skill 实体的仓库目录。创建后，所有入库的 skill 都会存放在这里，
              再以软链接或复制的方式装到各 agent 目录。
            </>
          }
          actions={
            <>
              <Btn
                variant="primary"
                onClick={async () => {
                  try {
                    await api.initStore();
                    say(`已创建 ${boot.storePath}`);
                    reloadAll();
                  } catch (e) {
                    say(errMsg(e), "err");
                  }
                }}
              >
                <Icon name="plus" size={15} color={T.primaryFg} />
                创建 {boot.storePath}
              </Btn>
              <Btn onClick={() => go("设置")}>改用其他路径…</Btn>
            </>
          }
        />
      </AppShell>
    );

  if (skills.error)
    return (
      <AppShell title="仓库">
        <EmptyState
          icon="alert"
          tone="danger"
          title="无法读取仓库目录"
          desc={<span style={{ fontFamily: T.mono, fontSize: fs.aux }}>{skills.error}</span>}
          actions={
            <>
              <Btn variant="primary" onClick={skills.reload}>
                <Icon name="refresh" size={15} color={T.primaryFg} />
                重试
              </Btn>
              <Btn onClick={() => go("设置")}>打开设置</Btn>
            </>
          }
        />
      </AppShell>
    );

  if (skills.loading)
    return (
      <AppShell title="仓库" subtitle={<Path>{boot?.storePath ?? ""}</Path>}>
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

  if (list.length === 0)
    return (
      <AppShell
        title="仓库"
        subtitle={<Path>{boot?.storePath ?? ""}</Path>}
        actions={
          <Btn variant="primary" onClick={() => go("发现")}>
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
              <Btn variant="primary" onClick={() => go("发现")}>
                <Icon name="search" size={15} color={T.primaryFg} />
                去发现页搜索
              </Btn>
              {counts.scattered > 0 && (
                <Btn onClick={() => go("散落 skill")}>迁移已有的 {counts.scattered} 个 skill</Btn>
              )}
            </>
          }
        />
      </AppShell>
    );

  /* ---------------- 正常态 ---------------- */

  const updatedCount = Object.values(checked).filter(Boolean).length;

  return (
    <AppShell
      title="仓库"
      subtitle={
        <>
          <Path>{boot?.storePath ?? ""}</Path>
          <span style={{ margin: "0 8px", color: T.border }}>·</span>
          {list.length} 个 skill
          {updatedCount > 0 && (
            <>
              <span style={{ margin: "0 8px", color: T.border }}>·</span>
              <span style={{ color: T.success }}>本次已更新 {updatedCount} 个</span>
            </>
          )}
        </>
      }
      actions={
        <>
          <Btn onClick={runBatchUpdate} disabled={updating || !!rowBusy}>
            {updating ? <Spinner /> : <Icon name="refresh" size={15} />}
            {updating ? "更新中…" : "批量更新"}
          </Btn>
          <Btn variant="primary" onClick={() => go("发现")}>
            <Icon name="plus" size={15} color={T.primaryFg} />
            添加 skill
          </Btn>
        </>
      }
      overlay={
        <>
          {(updating || !!rowBusy) && <TopProgress />}
          {deleting && (
            <Dialog
              title={`从仓库删除 ${deleting}？`}
              desc={
                backrefs === null
                  ? "正在查找引用它的位置…"
                  : backrefs.length > 0
                  ? "删除会移除仓库中的实体文件。以下位置仍在引用它，不一并清理会变成失效链接。"
                  : "删除会移除仓库中的实体文件。当前没有任何 agent 目录引用它，可以安全删除。"
              }
              onClose={() => setDeleting(null)}
              footer={
                <>
                  <Btn onClick={() => setDeleting(null)}>取消</Btn>
                  <Btn variant="danger" onClick={doDelete} disabled={backrefs === null}>
                    <Icon name="trash" size={15} color={T.destructive} />
                    删除
                  </Btn>
                </>
              }
            >
              <div style={{ border: "1px solid " + T.border, borderRadius: T.rBtn, overflow: "hidden" }}>
                {backrefs === null && (
                  <div style={{ padding: "9px 12px" }}>
                    <Skeleton />
                  </div>
                )}
                {backrefs?.map((r) => (
                  <div
                    key={r.dir}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      padding: "9px 12px",
                      borderBottom: "1px solid " + T.border,
                    }}
                  >
                    <Icon
                      name={r.kind === "managed" ? "link" : "copy"}
                      size={14}
                      color={r.kind === "managed" ? T.success : T.info}
                    />
                    <Path size={fs.body}>
                      {r.dir}/{deleting}
                    </Path>
                    {r.kind === "diverged" && <Badge tone="warning">副本已分叉</Badge>}
                  </div>
                ))}
                {backrefs?.length === 0 && (
                  <div style={{ padding: "9px 12px", fontSize: fs.aux, color: T.mutedFg }}>
                    没有任何位置引用它
                  </div>
                )}
              </div>
              {!!backrefs?.length && (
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
                  同时清理上述 {backrefs.length} 个引用
                </label>
              )}
            </Dialog>
          )}
        </>
      }
    >
      {/* 左：列表 */}
      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
        {bannerOpen && counts.scattered > 0 && (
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
              检测到 {counts.scattered} 个未纳管的 skill 实体散落在 agent 目录下
            </span>
            <div style={{ flex: 1 }} />
            <Btn size="sm" onClick={() => go("散落 skill")}>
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
            style={{ width: "100%", tableLayout: "fixed", borderCollapse: "collapse", fontSize: fs.body }}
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
                  已装位置
                </th>
              </tr>
            </thead>
            <tbody>
              {list.map((k) => {
                const on = k.name === cur?.name;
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
                    <td style={{ padding: "10px 8px 10px 8px", overflow: "hidden", borderRadius: on ? "8px 0 0 8px" : 0 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 7, overflow: "hidden" }}>
                        <span
                          style={{ fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                          title={k.name}
                        >
                          {k.name}
                        </span>
                        {checked[k.name] === true && <Badge tone="success">已更新</Badge>}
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
                        title={k.description ?? undefined}
                      >
                        {k.description ?? "（SKILL.md 里没有 description）"}
                      </div>
                    </td>
                    <td style={{ padding: "10px 8px" }}>
                      <div
                        style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                        title={k.source ?? undefined}
                      >
                        <Path>{k.source ?? "—"}</Path>
                      </div>
                    </td>
                    <td style={{ padding: "10px 8px", color: T.mutedFg, fontSize: fs.aux, whiteSpace: "nowrap" }}>
                      {k.updatedAt ?? "—"}
                    </td>
                    <td
                      style={{
                        padding: "10px 8px",
                        textAlign: "right",
                        whiteSpace: "nowrap",
                        borderRadius: on ? "0 8px 8px 0" : 0,
                      }}
                    >
                      {k.links.length > 0 ? (
                        <Badge tone="success">
                          <Icon name="link" size={11} color={T.success} />
                          {k.links.length}
                        </Badge>
                      ) : (
                        <Badge>未安装</Badge>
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
      {cur && (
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
              {checked[cur.name] === true && <Badge tone="success">已更新</Badge>}
              {checked[cur.name] === false && <Badge>已是最新</Badge>}
            </div>
            <div style={{ fontSize: fs.aux, color: T.mutedFg, marginTop: 6, lineHeight: 1.6 }}>
              {cur.description ?? "（SKILL.md 里没有 description）"}
            </div>
          </div>

          <div style={{ padding: "16px 20px", borderBottom: "1px solid " + T.border }}>
            {(
              [
                ["来源", cur.source ?? "本地迁移入库"],
                ["实体路径", cur.path],
                ["内容哈希", cur.hash ?? "—"],
                ["更新时间", cur.updatedAt ?? "—"],
              ] as [string, string][]
            ).map(([label, value]) => (
              <div key={label} style={{ display: "flex", gap: 12, padding: "4px 0" }}>
                <span style={{ width: 68, flexShrink: 0, fontSize: fs.aux, color: T.mutedFg }}>
                  {label}
                </span>
                <span style={{ fontFamily: T.mono, fontSize: fs.aux, wordBreak: "break-all" }}>
                  {value}
                </span>
              </div>
            ))}
            {cur.source && (
              <button
                onClick={() => openUrl(`https://github.com/${cur.source}`).catch(() => {})}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 5,
                  marginTop: 8,
                  fontSize: fs.aux,
                  color: T.fg,
                  background: "none",
                  border: "none",
                  padding: 0,
                  cursor: "pointer",
                }}
              >
                <Icon name="external" size={13} />
                在 GitHub 上查看
              </button>
            )}
          </div>

          <div style={{ padding: "16px 20px", flex: 1 }}>
            <div style={{ fontSize: fs.aux, color: T.mutedFg, marginBottom: 8 }}>
              当前安装位置（{cur.links.length}）
            </div>
            {cur.links.length === 0 && (
              <div
                style={{
                  border: "1px dashed " + T.border,
                  borderRadius: T.rBtn,
                  padding: "14px 12px",
                  textAlign: "center",
                }}
              >
                <div style={{ fontSize: fs.aux, color: T.mutedFg, marginBottom: 8 }}>
                  尚未装到任何 agent，当前不会生效
                </div>
                <Btn size="sm" variant="primary" onClick={() => go("链接矩阵")}>
                  去矩阵配置
                </Btn>
              </div>
            )}
            {cur.links.map((d) => (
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
                <span style={{ width: 6, height: 6, borderRadius: 999, background: T.success, flexShrink: 0 }} />
                <Path size={fs.aux}>{d}</Path>
              </div>
            ))}
          </div>

          <div style={{ display: "flex", gap: 8, padding: 16, borderTop: "1px solid " + T.border }}>
            <Btn
              style={{ flex: 1, justifyContent: "center" }}
              disabled={rowBusy === cur.name || updating}
              onClick={() => runUpdate(cur.name)}
            >
              {rowBusy === cur.name ? <Spinner /> : <Icon name="refresh" size={15} />}
              {rowBusy === cur.name ? "更新中…" : "检查更新"}
            </Btn>
            <Btn variant="danger" onClick={() => askDelete(cur.name)}>
              <Icon name="trash" size={15} color={T.destructive} />
              从库删除
            </Btn>
          </div>
        </aside>
      )}
    </AppShell>
  );
}
