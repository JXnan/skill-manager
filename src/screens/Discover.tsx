import { useState } from "react";
import { AppShell } from "../components/AppShell";
import { Badge, Btn, Card, EmptyState, Icon, Path, Skeleton, Spinner, T, TopProgress, fs } from "../components/ui";
import { openUrl } from "@tauri-apps/plugin-opener";
import { api, errMsg, type RegistryHit } from "../lib/api";
import { useAppData, useLog, useNav, useToast } from "../lib/shell";

type Phase = "idle" | "searching" | "done" | "failed";

export default function Discover() {
  const { go } = useNav();
  const { refresh } = useAppData();
  const log = useLog();
  const { say } = useToast();

  const [query, setQuery] = useState("");
  const [owner, setOwner] = useState("");
  const [phase, setPhase] = useState<Phase>("idle");
  const [hits, setHits] = useState<RegistryHit[]>([]);
  const [error, setError] = useState("");
  const [lastQuery, setLastQuery] = useState("");
  const [installed, setInstalled] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  const search = async () => {
    if (!query.trim()) return;
    setPhase("searching");
    setLastQuery(query.trim());
    try {
      setHits(await api.searchRegistry(query.trim(), owner.trim() || undefined));
      setPhase("done");
    } catch (e) {
      setError(errMsg(e));
      setPhase("failed");
    }
  };

  const acquire = async (pkg: string, skill: string) => {
    setBusy(skill);
    log.start(`入库 ${pkg} → ${skill}`);
    try {
      const r = await api.acquireSkill(pkg, skill);
      setInstalled((v) => [...v, skill]);
      say(`${r.name} 已入库`);
      refresh();
    } catch (e) {
      log.push(`✗ ${errMsg(e)}`);
      say(errMsg(e), "err");
    } finally {
      setBusy(null);
      log.finish();
    }
  };

  const searchBar = (
    <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
      <div style={{ position: "relative", flex: 1 }}>
        <span style={{ position: "absolute", left: 11, top: 10, pointerEvents: "none" }}>
          <Icon name="search" size={16} color={T.mutedFg} />
        </span>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && search()}
          placeholder="搜索 skills.sh，例如 react、code review、flutter"
          style={{
            width: "100%",
            height: 36,
            paddingLeft: 34,
            paddingRight: 12,
            border: "1px solid " + T.border,
            borderRadius: T.rBtn,
            fontSize: fs.body,
            color: T.fg,
            outline: "none",
            fontFamily: "inherit",
          }}
        />
      </div>
      <input
        value={owner}
        onChange={(e) => setOwner(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && search()}
        placeholder="限定 owner（可选）"
        style={{
          width: 176,
          height: 36,
          padding: "0 12px",
          border: "1px solid " + T.border,
          borderRadius: T.rBtn,
          fontSize: fs.body,
          color: T.fg,
          outline: "none",
          fontFamily: "inherit",
        }}
      />
      <Btn variant="primary" onClick={search} disabled={phase === "searching" || !query.trim()}>
        {phase === "searching" ? <Spinner color={T.primaryFg} /> : null}
        搜索
      </Btn>
    </div>
  );

  const header = (
    <>
      <div style={{ padding: "16px 24px 0" }}>{searchBar}</div>
      {installed.length > 0 && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            margin: "14px 24px 0",
            padding: "10px 12px",
            background: "#f0fdf4",
            border: "1px solid #bbf7d0",
            borderRadius: T.rBtn,
          }}
        >
          <Icon name="check" size={16} color={T.success} />
          <span style={{ fontSize: fs.body, color: "#14532d" }}>
            已入库 {installed.length} 个 skill，但还没有装到任何 agent —— 去矩阵配置后才会生效
          </span>
          <div style={{ flex: 1 }} />
          <Btn size="sm" variant="primary" onClick={() => go("链接矩阵")}>
            去矩阵配置
            <Icon name="arrowRight" size={14} color={T.primaryFg} />
          </Btn>
        </div>
      )}
    </>
  );

  const body = () => {
    if (phase === "idle")
      return (
        <EmptyState
          icon="search"
          title="搜索 skills.sh 上的 skill"
          desc="输入关键词开始搜索。结果来自 skills.sh 的公开接口，入库时由 npx skills 完成实际获取。"
        />
      );
    if (phase === "searching")
      return (
        <div style={{ padding: "18px 24px", display: "flex", flexDirection: "column", gap: 12 }}>
          {Array.from({ length: 4 }).map((_, i) => (
            <Card key={i} style={{ padding: 16, display: "flex", flexDirection: "column", gap: 10 }}>
              <Skeleton w={300} h={16} />
              <Skeleton w="70%" />
            </Card>
          ))}
        </div>
      );
    if (phase === "failed")
      return (
        <EmptyState
          icon="alert"
          tone="danger"
          title="无法连接 skills.sh"
          desc={
            <>
              <span style={{ fontFamily: T.mono, fontSize: fs.aux }}>{error}</span>
              <div style={{ marginTop: 8 }}>
                检查网络或代理后重试；已入库的 skill 不受影响，仍可正常安装与使用。
              </div>
            </>
          }
          actions={
            <Btn variant="primary" onClick={search}>
              <Icon name="refresh" size={15} color={T.primaryFg} />
              重试
            </Btn>
          }
        />
      );
    if (hits.length === 0)
      return (
        <EmptyState
          title={`没有找到与「${lastQuery}」相关的 skill`}
          desc="换个关键词试试，或用 owner 过滤缩小范围。"
        />
      );

    return (
      <div
        style={{
          flex: 1,
          overflowY: "auto",
          padding: "16px 24px 24px",
          display: "flex",
          flexDirection: "column",
          gap: 10,
        }}
      >
        <div style={{ fontSize: fs.aux, color: T.mutedFg }}>找到 {hits.length} 个结果</div>
        {hits.map((h) => {
          const done = installed.includes(h.skill);
          const loading = busy === h.skill;
          return (
            <Card
              key={h.pkg + h.skill}
              style={{ padding: 16, display: "flex", alignItems: "flex-start", gap: 16 }}
            >
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <span style={{ fontSize: fs.section, fontWeight: 600 }}>{h.skill}</span>
                  <Badge>
                    <Icon name="download" size={11} color={T.mutedFg} />
                    {h.installs}
                  </Badge>
                  {done && <Badge tone="success">已入库</Badge>}
                </div>
                {h.desc && (
                  <div style={{ fontSize: fs.body, color: T.mutedFg, marginTop: 5, lineHeight: 1.6 }}>
                    {h.desc}
                  </div>
                )}
                <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 8 }}>
                  <Path>{h.pkg}</Path>
                  <button
                    onClick={() => openUrl(`https://skills.sh/${h.pkg}/${h.skill}`).catch(() => {})}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 4,
                      fontSize: fs.aux,
                      color: T.fg,
                      background: "none",
                      border: "none",
                      padding: 0,
                      cursor: "pointer",
                    }}
                  >
                    <Icon name="external" size={12} />
                    详情
                  </button>
                </div>
              </div>
              <Btn
                variant={done ? "default" : "primary"}
                disabled={done || !!busy}
                onClick={() => acquire(h.pkg, h.skill)}
              >
                {loading ? (
                  <Spinner />
                ) : done ? (
                  <Icon name="check" size={15} color={T.success} />
                ) : (
                  <Icon name="download" size={15} color={T.primaryFg} />
                )}
                {loading ? "入库中…" : done ? "已入库" : "入库"}
              </Btn>
            </Card>
          );
        })}
      </div>
    );
  };

  return (
    <AppShell
      title="发现"
      subtitle="搜索 skills.sh 生态，一键入库到本地仓库"
      overlay={<>{(busy || phase === "searching") && <TopProgress />}</>}
    >
      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
        {header}
        {body()}
      </div>
    </AppShell>
  );
}
