import { useState } from "react";
import { AppShell } from "../components/AppShell";
import {
  Badge,
  Btn,
  Card,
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
import { searchHits } from "../data";

export default function Discover() {
  const nav = useNav();
  const s = useScreenState();

  const [query, setQuery] = useState(s.is("初始未搜索") ? "" : "react");
  const [owner, setOwner] = useState("");
  const [installed, setInstalled] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [logOpen, setLogOpen] = useState(false);
  const [logLines, setLogLines] = useState<string[]>([]);

  const acquire = (pkg: string, skill: string) => {
    setBusy(skill);
    setLogOpen(true);
    setLogLines([
      `$ npx skills add ${pkg} --skill ${skill} -a cline -y`,
      "  ↳ 暂存目录 /var/folders/…/skill-manager/staging/c19b",
    ]);
    const script = [
      `  ✓ ${skill} (copied) → ./.agents/skills/${skill}`,
      `  ↳ 移入仓库 ~/.skills-store/${skill}`,
      "  ↳ 写入 manifest.json（source / computedHash）",
      `✓ ${skill} 已入库。注意：尚未链接到任何 agent，去矩阵勾选后才生效`,
    ];
    script.forEach((line, i) =>
      setTimeout(() => {
        setLogLines((l) => [...l, line]);
        if (i === script.length - 1) {
          setBusy(null);
          setInstalled((v) => [...v, skill]);
        }
      }, (i + 1) * 520)
    );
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
      <Btn variant="primary">搜索</Btn>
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
            已入库 {installed.length} 个 skill，但还没有链接到任何 agent —— 去矩阵勾选目标后才会生效
          </span>
          <div style={{ flex: 1 }} />
          <Btn size="sm" variant="primary" onClick={() => nav.push("链接矩阵")}>
            去矩阵配置
            <Icon name="arrowRight" size={14} color={T.primaryFg} />
          </Btn>
        </div>
      )}
    </>
  );

  /* ---------------- 非正常态 ---------------- */
  if (s.is("初始未搜索"))
    return (
      <AppShell active="发现" title="发现" subtitle="搜索 skills.sh 生态，一键入库到本地仓库">
        <div style={{ flex: 1, display: "flex", flexDirection: "column" }}>
          {header}
          <EmptyState
            icon="search"
            title="搜索 skills.sh 上的 skill"
            desc="输入关键词开始搜索；也可以直接粘贴 owner/repo 或 GitHub 链接安装指定仓库里的 skill。"
          />
        </div>
      </AppShell>
    );

  if (s.is("搜索中"))
    return (
      <AppShell active="发现" title="发现" subtitle="搜索 skills.sh 生态，一键入库到本地仓库">
        <div style={{ flex: 1, display: "flex", flexDirection: "column" }}>
          <TopProgress />
          {header}
          <div style={{ padding: "18px 24px", display: "flex", flexDirection: "column", gap: 12 }}>
            {Array.from({ length: 4 }).map((_, i) => (
              <Card key={i} style={{ padding: 16, display: "flex", flexDirection: "column", gap: 10 }}>
                <Skeleton w={300} h={16} />
                <Skeleton w="70%" />
              </Card>
            ))}
          </div>
        </div>
      </AppShell>
    );

  if (s.is("无结果"))
    return (
      <AppShell active="发现" title="发现" subtitle="搜索 skills.sh 生态，一键入库到本地仓库">
        <div style={{ flex: 1, display: "flex", flexDirection: "column" }}>
          {header}
          <EmptyState
            title={`没有找到与「${query || "react"}」相关的 skill`}
            desc="换个关键词试试，或直接粘贴 owner/repo 从指定仓库安装。"
          />
        </div>
      </AppShell>
    );

  if (s.is("网络失败"))
    return (
      <AppShell active="发现" title="发现" subtitle="搜索 skills.sh 生态，一键入库到本地仓库">
        <div style={{ flex: 1, display: "flex", flexDirection: "column" }}>
          {header}
          <EmptyState
            icon="alert"
            tone="danger"
            title="无法连接 skills.sh"
            desc={
              <>
                请求 <Path size={fs.body}>https://skills.sh/api/search</Path> 超时。
                检查网络或代理设置后重试；已入库的 skill 不受影响，仍可正常链接与使用。
              </>
            }
            actions={
              <Btn variant="primary">
                <Icon name="refresh" size={15} color={T.primaryFg} />
                重试
              </Btn>
            }
          />
        </div>
      </AppShell>
    );

  /* ---------------- 正常态 ---------------- */
  return (
    <AppShell
      active="发现"
      title="发现"
      subtitle="搜索 skills.sh 生态，一键入库到本地仓库"
      overlay={
        <>
          {busy && <TopProgress />}
          {logOpen && (
            <LogDrawer lines={logLines} running={!!busy} onClose={() => setLogOpen(false)} />
          )}
        </>
      }
    >
      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
        {header}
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
          <div style={{ fontSize: fs.aux, color: T.mutedFg }}>
            找到 {searchHits.length} 个结果 · 按安装量排序
          </div>
          {searchHits.map((h) => {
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
                  <div style={{ fontSize: fs.body, color: T.mutedFg, marginTop: 5, lineHeight: 1.6 }}>
                    {h.desc}
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 8 }}>
                    <Path>{h.pkg}</Path>
                    <a
                      href={`https://skills.sh/${h.pkg}/${h.skill}`}
                      target="_blank"
                      rel="noreferrer"
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 4,
                        fontSize: fs.aux,
                        color: T.fg,
                        textDecoration: "none",
                      }}
                    >
                      <Icon name="external" size={12} />
                      详情
                    </a>
                  </div>
                </div>
                <Btn
                  variant={done ? "default" : "primary"}
                  disabled={done || loading}
                  onClick={() => acquire(h.pkg, h.skill)}
                >
                  {loading ? <Spinner /> : done ? <Icon name="check" size={15} color={T.success} /> : <Icon name="download" size={15} color={T.primaryFg} />}
                  {loading ? "入库中…" : done ? "已入库" : "入库"}
                </Btn>
              </Card>
            );
          })}
        </div>
      </div>
    </AppShell>
  );
}
