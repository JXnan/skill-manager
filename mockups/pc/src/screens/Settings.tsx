import { useState } from "react";
import { AppShell } from "../components/AppShell";
import { Badge, Btn, Card, Dialog, Icon, Path, T, fs } from "../components/ui";
import { useScreenState } from "../state-switcher";
import { STORE_PATH, projects as initialProjects, storeSkills } from "../data";

function Section({
  title,
  desc,
  children,
}: {
  title: string;
  desc?: string;
  children: React.ReactNode;
}) {
  return (
    <div style={{ marginBottom: 26 }}>
      <div style={{ fontSize: fs.section, fontWeight: 600, marginBottom: desc ? 3 : 10 }}>
        {title}
      </div>
      {desc && (
        <div style={{ fontSize: fs.aux, color: T.mutedFg, marginBottom: 10, lineHeight: 1.6 }}>
          {desc}
        </div>
      )}
      {children}
    </div>
  );
}

export default function Settings() {
  const s = useScreenState();
  const nodeMissing = s.is("Node 未找到");

  const [projects, setProjects] = useState(initialProjects);
  const [movePrompt, setMovePrompt] = useState(false);
  const [nodePath, setNodePath] = useState(
    nodeMissing ? "" : "~/.nvm/versions/node/v24.8.0/bin/node"
  );

  return (
    <AppShell
      active="设置"
      title="设置"
      overlay={
        movePrompt && (
          <Dialog
            title="更改仓库路径"
            desc="更改后，仓库中的实体会整体移动到新目录，并重建所有已建立的软链接。"
            width={540}
            onClose={() => setMovePrompt(false)}
            footer={
              <>
                <Btn onClick={() => setMovePrompt(false)}>取消</Btn>
                <Btn variant="primary" onClick={() => setMovePrompt(false)}>
                  选择新目录并迁移
                </Btn>
              </>
            }
          >
            <div
              style={{
                border: "1px solid " + T.border,
                borderRadius: T.rBtn,
                padding: "12px 14px",
                fontSize: fs.aux,
                color: T.mutedFg,
                lineHeight: 1.7,
              }}
            >
              将执行：
              <div style={{ marginTop: 6, fontFamily: T.mono, color: T.fg }}>
                1. 移动 {storeSkills.length} 个实体到新目录
                <br />
                2. 重建 {storeSkills.reduce((n, k) => n + k.links.length, 0)} 个软链接指向新路径
                <br />
                3. 更新 manifest.json
              </div>
              <div style={{ marginTop: 8 }}>
                过程中任一步失败会整体回滚，不会出现半迁移状态。
              </div>
            </div>
          </Dialog>
        )
      }
    >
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
                  仓库浏览与软链接管理不受影响，仍可正常使用。
                </div>
              </div>
            </div>
          )}

          <Section
            title="仓库路径"
            desc="所有 skill 实体集中存放的中立目录。各 agent 目录下只放指向这里的软链接。"
          >
            <Card style={{ padding: "14px 16px", display: "flex", alignItems: "center", gap: 12 }}>
              <Icon name="box" size={17} color={T.mutedFg} />
              <div style={{ minWidth: 0 }}>
                <Path size={fs.body}>{STORE_PATH}</Path>
                <div style={{ fontSize: fs.badge, color: T.mutedFg, marginTop: 3 }}>
                  {storeSkills.length} 个 skill · 共 3.2 MB
                </div>
              </div>
              <div style={{ flex: 1 }} />
              <Btn size="sm">
                <Icon name="external" size={14} />
                在访达中显示
              </Btn>
              <Btn size="sm" onClick={() => setMovePrompt(true)}>
                更改…
              </Btn>
            </Card>
          </Section>

          <Section
            title="Node 运行时"
            desc="入库与更新通过 npx skills 完成，需要本机的 Node。留空则按 nvm、Homebrew、登录 Shell 的顺序自动探测。"
          >
            <Card style={{ padding: "14px 16px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <input
                  value={nodePath}
                  onChange={(e) => setNodePath(e.target.value)}
                  placeholder="/usr/local/bin/node"
                  style={{
                    flex: 1,
                    height: 34,
                    padding: "0 10px",
                    border: "1px solid " + (nodeMissing && !nodePath ? T.destructive : T.border),
                    borderRadius: T.rBtn,
                    fontSize: fs.aux,
                    fontFamily: T.mono,
                    outline: "none",
                  }}
                />
                <Btn size="sm">
                  <Icon name="folder" size={14} />
                  浏览…
                </Btn>
                <Btn size="sm">重新探测</Btn>
              </div>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 7,
                  marginTop: 10,
                  fontSize: fs.aux,
                }}
              >
                {nodeMissing && !nodePath ? (
                  <>
                    <Icon name="x" size={14} color={T.destructive} />
                    <span style={{ color: T.destructive }}>自动探测失败：PATH 中没有 node</span>
                  </>
                ) : (
                  <>
                    <Icon name="check" size={14} color={T.success} />
                    <span style={{ color: T.mutedFg }}>
                      已就绪 · node v24.8.0 · skills CLI v1.5.20（npx 缓存命中，调用约 45ms）
                    </span>
                  </>
                )}
              </div>
            </Card>
          </Section>

          <Section
            title="已登记项目"
            desc="登记后可在链接矩阵中切换到该项目作用域，把 skill 链接到项目内的 agent 目录。不做全盘扫描。"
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
                  <Badge>{i === 0 ? "2 个目录" : i === 1 ? "1 个目录" : "无 agent 目录"}</Badge>
                  <div style={{ flex: 1 }} />
                  <Btn
                    size="sm"
                    variant="ghost"
                    title="移除登记（不会改动项目文件）"
                    onClick={() => setProjects((v) => v.filter((x) => x !== p))}
                  >
                    <Icon name="x" size={14} />
                  </Btn>
                </div>
              ))}
              <div style={{ padding: 10, borderTop: "1px solid " + T.border }}>
                <Btn
                  size="sm"
                  onClick={() =>
                    setProjects((v) => [...v, "~/Documents/Demo/next/blog-" + (v.length + 1)])
                  }
                >
                  <Icon name="plus" size={14} />
                  添加项目目录…
                </Btn>
              </div>
            </Card>
          </Section>

          <Section title="关于">
            <Card style={{ padding: "14px 16px" }}>
              {[
                ["Skill Manager", "0.1.0"],
                ["Tauri", "2.11.5"],
                ["skills CLI", "v1.5.20（按需通过 npx 调用，不随应用打包）"],
                ["已识别 agent", "75 个目录映射"],
              ].map(([k, v]) => (
                <div key={k} style={{ display: "flex", padding: "3px 0", fontSize: fs.aux }}>
                  <span style={{ width: 130, color: T.mutedFg }}>{k}</span>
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
