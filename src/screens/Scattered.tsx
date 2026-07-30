import { useState } from "react";
import { AppShell } from "../components/AppShell";
import { Badge, Btn, Card, Dialog, EmptyState, Icon, Path, Skeleton, Spinner, T, fs } from "../components/ui";
import { api, errMsg, type ScatteredItem, type ScatteredReport } from "../lib/api";
import { useAppData, useAsync, useNav, useToast } from "../lib/shell";

export default function Scattered() {
  const { go } = useNav();
  const { boot, refresh } = useAppData();
  const { say } = useToast();

  const report = useAsync<ScatteredReport>(() => api.listScattered(), []);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<ScatteredItem | null>(null);
  const [backfill, setBackfill] = useState(true);
  const [keepBackup, setKeepBackup] = useState(true);
  const [newName, setNewName] = useState("");

  const items = report.data?.items ?? [];
  const dangling = report.data?.dangling ?? [];

  const openConfirm = (it: ScatteredItem) => {
    setConfirm(it);
    setBackfill(true);
    setKeepBackup(true);
    setNewName(it.suggestedName);
  };

  const doMigrate = async () => {
    const it = confirm!;
    setConfirm(null);
    setBusy(it.path);
    try {
      const r = await api.migrateScattered(it.path, newName.trim(), backfill, keepBackup);
      say(
        `${it.name} 已入库为 ${r.name}` +
          (r.backfilled ? "，原位置已回填软链接" : "") +
          (r.backup ? "，已备份" : "")
      );
      report.reload();
      refresh();
    } catch (e) {
      say(errMsg(e), "err");
    } finally {
      setBusy(null);
    }
  };

  const doClean = async () => {
    try {
      const n = await api.cleanDangling();
      say(`已清理 ${n} 个失效软链接`);
      report.reload();
    } catch (e) {
      say(errMsg(e), "err");
    }
  };

  /* ---------------- 非正常态 ---------------- */

  if (report.error)
    return (
      <AppShell title="散落 skill">
        <EmptyState
          icon="alert"
          tone="danger"
          title="扫描失败"
          desc={<span style={{ fontFamily: T.mono, fontSize: fs.aux }}>{report.error}</span>}
          actions={
            <Btn variant="primary" onClick={report.reload}>
              <Icon name="refresh" size={15} color={T.primaryFg} />
              重试
            </Btn>
          }
        />
      </AppShell>
    );

  if (report.loading)
    return (
      <AppShell title="散落 skill">
        <div style={{ flex: 1, padding: 24, display: "flex", flexDirection: "column", gap: 14 }}>
          <Skeleton w={280} h={18} />
          {Array.from({ length: 6 }).map((_, i) => (
            <Card key={i} style={{ padding: 14, display: "flex", gap: 16, alignItems: "center" }}>
              <Skeleton w={170} />
              <Skeleton w={220} />
              <div style={{ flex: 1 }} />
              <Skeleton w={96} h={28} r={8} />
            </Card>
          ))}
        </div>
      </AppShell>
    );

  if (items.length === 0 && dangling.length === 0)
    return (
      <AppShell title="散落 skill" actions={<Btn onClick={report.reload}><Icon name="refresh" size={15} />重新扫描</Btn>}>
        <EmptyState
          icon="check"
          title="所有 skill 都已纳管"
          desc={
            <>
              已扫描全部已安装 agent 的全局目录与 {boot?.projects.length ?? 0} 个已登记项目，
              没有发现仓库之外的 skill 实体，也没有失效软链接。
            </>
          }
          actions={
            <Btn onClick={() => go("链接矩阵")}>
              <Icon name="grid" size={15} />
              查看链接矩阵
            </Btn>
          }
        />
      </AppShell>
    );

  /* ---------------- 正常态 ---------------- */

  const groups = items.reduce<Record<string, ScatteredItem[]>>((acc, it) => {
    (acc[it.dir] ??= []).push(it);
    return acc;
  }, {});

  return (
    <AppShell
      title="散落 skill"
      subtitle={`${items.length} 个 skill 实体直接躺在 agent 目录里，未纳入仓库管理`}
      actions={
        <Btn onClick={report.reload}>
          <Icon name="refresh" size={15} />
          重新扫描
        </Btn>
      }
      overlay={
        confirm && (
          <Dialog
            title={`迁移 ${confirm.name} 到仓库`}
            desc={
              <>
                实体会从 <Path size={fs.aux}>{confirm.dir}/{confirm.name}</Path> 移动到仓库；
                迁移只在你点击确认时发生，不会自动处理其他条目。
              </>
            }
            width={560}
            onClose={() => setConfirm(null)}
            footer={
              <>
                <Btn onClick={() => setConfirm(null)}>取消</Btn>
                <Btn variant="primary" onClick={doMigrate} disabled={!newName.trim()}>
                  <Icon name="box" size={15} color={T.primaryFg} />
                  开始迁移
                </Btn>
              </>
            }
          >
            {confirm.duplicate && (
              <div
                style={{
                  display: "flex",
                  gap: 8,
                  padding: "10px 12px",
                  background: "#fffbeb",
                  border: "1px solid #fde68a",
                  borderRadius: T.rBtn,
                  marginBottom: 14,
                }}
              >
                <Icon name="alert" size={16} color={T.warning} />
                <div style={{ fontSize: fs.aux, color: "#78350f", lineHeight: 1.6 }}>
                  仓库中已存在同名 skill <strong>{confirm.name}</strong>。为避免覆盖，已为你改名；
                  也可以自行填写另一个名字。
                </div>
              </div>
            )}

            <label style={{ display: "block", fontSize: fs.aux, color: T.mutedFg, marginBottom: 5 }}>
              入库名称
            </label>
            <input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              style={{
                width: "100%",
                height: 34,
                padding: "0 10px",
                border: "1px solid " + (confirm.duplicate ? T.warning : T.border),
                borderRadius: T.rBtn,
                fontSize: fs.body,
                fontFamily: T.mono,
                outline: "none",
              }}
            />

            <div style={{ marginTop: 14, display: "flex", flexDirection: "column", gap: 9 }}>
              <label style={{ display: "flex", gap: 8, fontSize: fs.body, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={backfill}
                  onChange={(e) => setBackfill(e.target.checked)}
                  style={{ marginTop: 3 }}
                />
                <span>
                  原位置回填软链接
                  <div style={{ fontSize: fs.aux, color: T.mutedFg, marginTop: 2 }}>
                    {confirm.agents.join("、")} 继续在原路径读到它，迁移对 agent 完全无感知
                  </div>
                </span>
              </label>
              <label style={{ display: "flex", gap: 8, fontSize: fs.body, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={keepBackup}
                  onChange={(e) => setKeepBackup(e.target.checked)}
                  style={{ marginTop: 3 }}
                />
                <span>
                  迁移前备份原目录
                  <div style={{ fontSize: fs.aux, color: T.mutedFg, marginTop: 2 }}>
                    备份到应用数据目录下的 backups/，出问题可手工回滚
                  </div>
                </span>
              </label>
            </div>
          </Dialog>
        )
      }
    >
      <div style={{ flex: 1, minWidth: 0, overflowY: "auto", padding: "16px 24px 24px" }}>
        {items.length > 0 && (
          <div
            style={{
              display: "flex",
              gap: 10,
              padding: "11px 13px",
              background: T.muted,
              borderRadius: T.rBtn,
              marginBottom: 18,
            }}
          >
            <Icon name="alert" size={16} color={T.mutedFg} style={{ marginTop: 1 }} />
            <div style={{ fontSize: fs.aux, color: T.mutedFg, lineHeight: 1.65 }}>
              这些 skill 目前工作正常，只是不受统一管理——无法批量升级，也无法一键装到别的 agent。
              迁移会把实体移入仓库并在原位置留下软链接。
              <strong style={{ color: T.fg }}>不会自动处理，每条都需要你单独确认。</strong>
            </div>
          </div>
        )}

        {Object.entries(groups).map(([dir, list]) => (
          <div key={dir} style={{ marginBottom: 22 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 9 }}>
              <Icon name="folder" size={15} color={T.mutedFg} />
              <span style={{ fontFamily: T.mono, fontSize: fs.body, fontWeight: 500 }}>{dir}</span>
              <Badge>{list[0].agents.join("、")}</Badge>
              <span style={{ fontSize: fs.aux, color: T.mutedFg }}>{list.length} 个未纳管</span>
            </div>

            <Card style={{ overflow: "hidden" }}>
              {list.map((it, idx) => {
                const loading = busy === it.path;
                return (
                  <div
                    key={it.path}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 12,
                      padding: "11px 14px",
                      borderTop: idx === 0 ? undefined : "1px solid " + T.border,
                    }}
                  >
                    <span
                      style={{ width: 7, height: 7, borderRadius: 999, background: T.warning, flexShrink: 0 }}
                    />
                    <span style={{ fontSize: fs.body, fontWeight: 500, minWidth: 190 }}>{it.name}</span>
                    <Path>{it.size}</Path>
                    {it.duplicate && <Badge tone="warning">与仓库重名</Badge>}
                    <div style={{ flex: 1 }} />
                    <Btn size="sm" disabled={!!busy} onClick={() => openConfirm(it)}>
                      {loading ? <Spinner size={13} /> : <Icon name="box" size={14} />}
                      {loading ? "迁移中…" : "迁移到仓库"}
                    </Btn>
                  </div>
                );
              })}
            </Card>
          </div>
        ))}

        <div style={{ marginTop: 28 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 9 }}>
            <Icon name="unlink" size={15} color={T.mutedFg} />
            <span style={{ fontSize: fs.section, fontWeight: 600 }}>失效软链接</span>
            <span style={{ fontSize: fs.aux, color: T.mutedFg }}>
              指向已不存在的目标，agent 读取时会报错
            </span>
            <div style={{ flex: 1 }} />
            {dangling.length > 0 && (
              <Btn size="sm" variant="danger" onClick={doClean}>
                <Icon name="trash" size={14} color={T.destructive} />
                一键清理 {dangling.length} 个
              </Btn>
            )}
          </div>
          <Card style={{ overflow: "hidden" }}>
            {dangling.length === 0 ? (
              <div
                style={{
                  padding: 14,
                  fontSize: fs.aux,
                  color: T.mutedFg,
                  display: "flex",
                  gap: 7,
                  alignItems: "center",
                }}
              >
                <Icon name="check" size={14} color={T.success} />
                没有失效软链接
              </div>
            ) : (
              dangling.map((d, i) => (
                <div
                  key={d.path}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    padding: "11px 14px",
                    borderTop: i === 0 ? undefined : "1px solid " + T.border,
                  }}
                >
                  <Icon name="alert" size={15} color={T.destructive} />
                  <div style={{ minWidth: 0 }}>
                    <Path size={fs.body}>{d.display}</Path>
                    <div style={{ fontSize: fs.badge, color: T.mutedFg, marginTop: 2 }}>
                      指向 {d.target}（已不存在）
                    </div>
                  </div>
                </div>
              ))
            )}
          </Card>
        </div>
      </div>
    </AppShell>
  );
}
