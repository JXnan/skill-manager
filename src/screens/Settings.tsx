import { useEffect, useState, type ReactNode } from "react";
import { AppShell } from "../components/AppShell";
import { Badge, Btn, Card, Icon, Path, T, fs } from "../components/ui";
import { open } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { api, errMsg } from "../lib/api";
import { useAppData, useToast } from "../lib/shell";

function Section({ title, desc, children }: { title: string; desc?: string; children: ReactNode }) {
  return (
    <div style={{ marginBottom: 26 }}>
      <div style={{ fontSize: fs.section, fontWeight: 600, marginBottom: desc ? 3 : 10 }}>{title}</div>
      {desc && (
        <div style={{ fontSize: fs.aux, color: T.mutedFg, marginBottom: 10, lineHeight: 1.6 }}>{desc}</div>
      )}
      {children}
    </div>
  );
}

export default function Settings() {
  const { boot, counts, refresh } = useAppData();
  const { say } = useToast();

  const [nodePath, setNodePath] = useState("");
  const [nodeDesc, setNodeDesc] = useState("");
  const [projects, setProjects] = useState<string[]>([]);
  const [dirCounts, setDirCounts] = useState<Record<string, number>>({});

  useEffect(() => {
    if (!boot) return;
    setProjects(boot.projects);
    setNodeDesc(boot.nodeDesc);
  }, [boot]);

  // 每个项目里已存在几个 agent 目录
  useEffect(() => {
    let alive = true;
    Promise.all(
      projects.map((p) => api.projectDirCount(p).then((n) => [p, n] as const).catch(() => [p, 0] as const))
    ).then((rs) => alive && setDirCounts(Object.fromEntries(rs)));
    return () => {
      alive = false;
    };
  }, [projects]);

  const nodeMissing = !boot?.node;

  const pickStore = async () => {
    const dir = await open({ directory: true, title: "选择仓库目录" });
    if (typeof dir !== "string") return;
    try {
      await api.setStorePath(dir);
      await api.initStore();
      say(`仓库路径已改为 ${dir}`);
      refresh();
    } catch (e) {
      say(errMsg(e), "err");
    }
  };

  const pickNode = async () => {
    const f = await open({ directory: false, title: "选择 node 可执行文件" });
    if (typeof f !== "string") return;
    setNodePath(f);
    await saveNode(f);
  };

  const saveNode = async (p: string | null) => {
    try {
      setNodeDesc(await api.setNodePath(p));
      say("Node 路径已保存");
      refresh();
    } catch (e) {
      say(errMsg(e), "err");
    }
  };

  const addProject = async () => {
    const dir = await open({ directory: true, title: "选择项目目录" });
    if (typeof dir !== "string") return;
    try {
      setProjects(await api.projectsAdd(dir));
      say(`已登记项目 ${dir}`);
      refresh();
    } catch (e) {
      say(errMsg(e), "err");
    }
  };

  return (
    <AppShell title="设置">
      <div style={{ flex: 1, overflowY: "auto", padding: "20px 24px 40px" }}>
        <div style={{ maxWidth: 720 }}>
          {nodeMissing && (
            <div
              style={{
                display: "flex",
                gap: 10,
                padding: "12px 14px",
                background: "#fef2f2",
                border: "1px solid #fecaca",
                borderRadius: T.rCard,
                marginBottom: 22,
              }}
            >
              <Icon name="alert" size={17} color={T.destructive} style={{ marginTop: 1 }} />
              <div>
                <div style={{ fontSize: fs.body, fontWeight: 500, color: "#7f1d1d" }}>
                  未找到 Node，入库与更新功能不可用
                </div>
                <div style={{ fontSize: fs.aux, color: "#991b1b", marginTop: 4, lineHeight: 1.65 }}>
                  从访达启动的应用只继承最小 PATH（<Path size={fs.aux}>/usr/bin:/bin</Path>），
                  读不到 nvm 安装的 Node。请在下方手动指定 node 可执行文件路径。
                  仓库浏览与安装管理不受影响，仍可正常使用。
                </div>
              </div>
            </div>
          )}

          <Section
            title="仓库路径"
            desc="所有 skill 实体集中存放的中立目录。刻意不用 ~/.agents/skills——那是 Cline / Zed / Warp 等 agent 的全局目录，库设在那里会导致入库即生效且无法单独关闭。"
          >
            <Card style={{ padding: "14px 16px", display: "flex", alignItems: "center", gap: 12 }}>
              <Icon name="box" size={17} color={T.mutedFg} />
              <div style={{ minWidth: 0 }}>
                <Path size={fs.body}>{boot?.storePath ?? "—"}</Path>
                <div style={{ fontSize: fs.badge, color: T.mutedFg, marginTop: 3 }}>
                  {counts.store} 个 skill{boot && !boot.storeExists ? " · 目录尚未创建" : ""}
                </div>
              </div>
              <div style={{ flex: 1 }} />
              <Btn
                size="sm"
                disabled={!boot?.storeExists}
                onClick={() =>
                  boot && revealItemInDir(boot.storeFull).catch((e) => say(errMsg(e), "err"))
                }
              >
                <Icon name="external" size={14} />
                在访达中显示
              </Btn>
              <Btn size="sm" onClick={pickStore}>
                更改…
              </Btn>
            </Card>
          </Section>

          <Section
            title="Node 运行时"
            desc="入库与更新通过 npx skills 完成，需要本机的 Node。留空则按 PATH、nvm、Homebrew、登录 Shell 的顺序自动探测。"
          >
            <Card style={{ padding: "14px 16px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <input
                  value={nodePath}
                  onChange={(e) => setNodePath(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && saveNode(nodePath || null)}
                  placeholder={boot?.node ?? "/usr/local/bin/node"}
                  style={{
                    flex: 1,
                    height: 34,
                    padding: "0 10px",
                    border: "1px solid " + (nodeMissing ? T.destructive : T.border),
                    borderRadius: T.rBtn,
                    fontSize: fs.aux,
                    fontFamily: T.mono,
                    outline: "none",
                  }}
                />
                <Btn size="sm" onClick={pickNode}>
                  <Icon name="folder" size={14} />
                  浏览…
                </Btn>
                <Btn size="sm" onClick={() => saveNode(nodePath || null)}>
                  重新探测
                </Btn>
              </div>
              <div style={{ display: "flex", alignItems: "flex-start", gap: 7, marginTop: 10, fontSize: fs.aux }}>
                <Icon
                  name={nodeMissing ? "x" : "check"}
                  size={14}
                  color={nodeMissing ? T.destructive : T.success}
                  style={{ marginTop: 2, flexShrink: 0 }}
                />
                <span style={{ color: nodeMissing ? T.destructive : T.mutedFg, lineHeight: 1.6 }}>
                  {nodeDesc}
                </span>
              </div>
            </Card>
          </Section>

          <Section
            title="已登记项目"
            desc="登记后可在链接矩阵中切换到该项目作用域，把 skill 装到项目内的 agent 目录。不做全盘扫描。"
          >
            <Card style={{ overflow: "hidden" }}>
              {projects.map((p, i) => (
                <div
                  key={p}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    padding: "11px 14px",
                    borderTop: i === 0 ? undefined : "1px solid " + T.border,
                  }}
                >
                  <Icon name="folder" size={15} color={T.mutedFg} />
                  <Path size={fs.body}>{p}</Path>
                  <Badge>
                    {dirCounts[p] === undefined
                      ? "检测中…"
                      : dirCounts[p] > 0
                      ? `${dirCounts[p]} 个目录`
                      : "无 agent 目录"}
                  </Badge>
                  <div style={{ flex: 1 }} />
                  <Btn
                    size="sm"
                    variant="ghost"
                    title="移除登记（不会改动项目文件）"
                    onClick={async () => {
                      try {
                        setProjects(await api.projectsRemove(p));
                        refresh();
                      } catch (e) {
                        say(errMsg(e), "err");
                      }
                    }}
                  >
                    <Icon name="x" size={14} />
                  </Btn>
                </div>
              ))}
              {projects.length === 0 && (
                <div style={{ padding: "14px", fontSize: fs.aux, color: T.mutedFg }}>
                  还没有登记任何项目。
                </div>
              )}
              <div style={{ padding: 10, borderTop: "1px solid " + T.border }}>
                <Btn size="sm" onClick={addProject}>
                  <Icon name="plus" size={14} />
                  添加项目目录…
                </Btn>
              </div>
            </Card>
          </Section>

          <Section title="关于">
            <Card style={{ padding: "14px 16px" }}>
              {[
                ["Skill Manager", boot?.appVersion ?? "—"],
                ["agent 目录映射", `${boot?.agentCount ?? 0} 个（本机检测到 ${boot?.installedAgents ?? 0} 个已安装）`],
                ["映射来源", boot?.cliSource ?? "—"],
                ["skills CLI", "按需通过 npx 调用，不随应用打包"],
              ].map(([k, v]) => (
                <div key={k} style={{ display: "flex", padding: "3px 0", fontSize: fs.aux }}>
                  <span style={{ width: 150, color: T.mutedFg, flexShrink: 0 }}>{k}</span>
                  <span>{v}</span>
                </div>
              ))}
            </Card>
          </Section>
        </div>
      </div>
    </AppShell>
  );
}
