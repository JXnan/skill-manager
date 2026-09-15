import { useEffect, useState, type ReactNode } from "react";
import { AppShell } from "../components/AppShell";
import { Badge, Btn, Card, Icon, Path, T, fs } from "../components/ui";
import { open } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { api, errMsg, type AgentView } from "../lib/api";
import { useAppData, useToast } from "../lib/shell";

const DEFAULT_MANAGED_AGENT_IDS = ["universal", "codex", "cursor", "claude-code"];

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

/** 返回设置页中更容易理解的 Agent 名称。
 *
 * 函数作用：
 * 将注册表中的内部 universal 名称转换为用户能直接识别的“通用目录”。
 *
 * 参数说明：
 * @param agent Agent 注册表展示对象。
 *
 * 返回值说明：
 * @returns 用于页面展示的 Agent 名称。
 */
function agentTitle(agent: AgentView): string {
  return agent.id === "universal" ? "通用目录" : agent.displayName;
}

/** 返回 Agent 的全局与项目级 Skill 路径摘要。
 *
 * 函数作用：
 * 在一行内说明该 Agent 可能使用的全局目录和项目目录，帮助用户判断勾选范围。
 *
 * 参数说明：
 * @param agent Agent 注册表展示对象。
 *
 * 返回值说明：
 * @returns 面向用户的目录摘要文本。
 */
function agentPaths(agent: AgentView): string {
  const global = agent.globalDir ? `全局 ${agent.globalDir}` : "仅项目级";
  return agent.projectDir ? `${global} · 项目 ${agent.projectDir}` : global;
}

export default function Settings() {
  const { boot, counts, refresh } = useAppData();
  const { say } = useToast();

  const [nodePath, setNodePath] = useState("");
  const [nodeDesc, setNodeDesc] = useState("");
  const [projects, setProjects] = useState<string[]>([]);
  const [dirCounts, setDirCounts] = useState<Record<string, number>>({});
  const [selectedAgents, setSelectedAgents] = useState<string[]>([]);
  const [savedAgents, setSavedAgents] = useState<string[]>([]);
  const [agentQuery, setAgentQuery] = useState("");
  const [agentSaving, setAgentSaving] = useState(false);

  useEffect(() => {
    if (!boot) return;
    setProjects(boot.projects);
    setNodeDesc(boot.nodeDesc);
    const enabled = boot.agents.filter((agent) => agent.enabled).map((agent) => agent.id);
    setSelectedAgents(enabled);
    setSavedAgents(enabled);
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

  /** 切换单个 Agent 是否纳入管理范围。
   *
   * 函数作用：
   * 更新设置页的本地草稿，保存按钮确认后才写入应用配置。
   *
   * 参数说明：
   * @param id Agent 的稳定 ID。
   *
   * 返回值说明：
   * 无返回值。
   */
  const toggleAgent = (id: string) => {
    setSelectedAgents((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id]
    );
  };

  /** 保存 Agent 管理范围。
   *
   * 函数作用：
   * 将用户选择的 Agent 交给 Rust 配置层持久化，并刷新各页面的目标目录数据。
   *
   * 参数说明：
   * 无参数。
   *
   * 返回值说明：
   * @returns 异步完成后无返回值；失败时通过页面提示告知用户。
   */
  const saveManagedAgents = async () => {
    setAgentSaving(true);
    try {
      const agents = await api.setManagedAgents(selectedAgents);
      const enabled = agents.filter((agent) => agent.enabled).map((agent) => agent.id);
      setSelectedAgents(enabled);
      setSavedAgents(enabled);
      say("AI 工具管理范围已保存");
      refresh();
    } catch (e) {
      say(errMsg(e), "err");
    } finally {
      setAgentSaving(false);
    }
  };

  const agentRows = (boot?.agents ?? []).filter((agent) => {
    const q = agentQuery.trim().toLowerCase();
    return !q || `${agentTitle(agent)} ${agent.id} ${agentPaths(agent)}`.toLowerCase().includes(q);
  });
  const agentSelectionChanged =
    selectedAgents.length !== savedAgents.length || selectedAgents.some((id) => !savedAgents.includes(id));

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
            title="管理的 AI 工具"
            desc="选择要纳入链接矩阵、散落扫描和引用统计的 AI 工具。未勾选的目录不会被本工具修改。"
          >
            <Card style={{ overflow: "hidden" }}>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  padding: "12px 14px",
                  borderBottom: "1px solid " + T.border,
                }}
              >
                <Badge tone={selectedAgents.length > 0 ? "success" : "warning"}>
                  已选择 {selectedAgents.length} / {boot?.agents.length ?? 0}
                </Badge>
                <span style={{ flex: 1 }} />
                <Btn
                  size="sm"
                  variant="ghost"
                  onClick={() => setSelectedAgents(DEFAULT_MANAGED_AGENT_IDS.filter((id) => boot?.agents.some((a) => a.id === id)))}
                >
                  恢复默认
                </Btn>
                <Btn
                  size="sm"
                  variant="primary"
                  disabled={!agentSelectionChanged || agentSaving}
                  onClick={saveManagedAgents}
                >
                  {agentSaving ? "保存中…" : "保存选择"}
                </Btn>
              </div>
              <div style={{ padding: "10px 14px", borderBottom: "1px solid " + T.border }}>
                <input
                  value={agentQuery}
                  onChange={(e) => setAgentQuery(e.target.value)}
                  placeholder="搜索 AI 工具"
                  style={{
                    width: "100%",
                    height: 32,
                    boxSizing: "border-box",
                    padding: "0 10px",
                    border: "1px solid " + T.border,
                    borderRadius: T.rBtn,
                    fontSize: fs.aux,
                    outline: "none",
                  }}
                />
              </div>
              <div style={{ maxHeight: 360, overflowY: "auto" }}>
                {agentRows.map((agent, i) => {
                  const checked = selectedAgents.includes(agent.id);
                  return (
                    <label
                      key={agent.id}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 10,
                        padding: "10px 14px",
                        borderTop: i === 0 ? undefined : "1px solid " + T.border,
                        background: checked ? "#fafafa" : T.bg,
                        cursor: "pointer",
                      }}
                    >
                      <input type="checkbox" checked={checked} onChange={() => toggleAgent(agent.id)} />
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
                          <span style={{ fontSize: fs.body, fontWeight: 500 }}>{agentTitle(agent)}</span>
                          {agent.id === "universal" && <Badge tone="info">agents/skills</Badge>}
                          <Badge tone={agent.installed ? "success" : "muted"}>
                            {agent.installed ? "已检测" : "未检测到"}
                          </Badge>
                        </div>
                        <div
                          style={{
                            marginTop: 3,
                            color: T.mutedFg,
                            fontSize: fs.badge,
                            fontFamily: T.mono,
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {agentPaths(agent)}
                        </div>
                      </div>
                    </label>
                  );
                })}
                {agentRows.length === 0 && (
                  <div style={{ padding: 16, color: T.mutedFg, fontSize: fs.aux }}>没有匹配的 AI 工具。</div>
                )}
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
