import type { ReactNode } from "react";
import { useNav } from "../nav";
import { Icon, Keyframes, T, fs } from "./ui";
import { STORE_PATH, scattered, storeSkills } from "../data";

// 应用外壳：常驻左侧导航 + 顶部标题栏 + 内容区。
// 这是产品自身的导航（真实 App UI），不是效果图切换器——
// 点击导航项通过 useNav().push 真实跳转到对应页面。

const NAV: { name: string; icon: string; badge?: () => string | null }[] = [
  { name: "仓库", icon: "box", badge: () => String(storeSkills.length) },
  { name: "链接矩阵", icon: "grid" },
  { name: "发现", icon: "search" },
  { name: "散落 skill", icon: "scatter", badge: () => String(scattered.length) },
  { name: "设置", icon: "gear" },
];

export function AppShell({
  active,
  title,
  subtitle,
  actions,
  children,
  overlay,
}: {
  active: string;
  title: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  /** 弹层/抽屉等页内浮层，相对内容区绝对定位 */
  overlay?: ReactNode;
}) {
  const nav = useNav();
  return (
    <div style={{ display: "flex", height: "100vh", background: T.bg, color: T.fg }}>
      <Keyframes />

      {/* 左侧导航 */}
      <aside
        style={{
          width: 216,
          flexShrink: 0,
          background: T.sidebar,
          borderRight: "1px solid " + T.border,
          display: "flex",
          flexDirection: "column",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            padding: "16px 16px 12px",
          }}
        >
          <div
            style={{
              width: 26,
              height: 26,
              borderRadius: 7,
              background: T.primary,
              display: "grid",
              placeItems: "center",
            }}
          >
            <Icon name="link" size={14} color={T.primaryFg} />
          </div>
          <span style={{ fontSize: fs.body, fontWeight: 600 }}>Skill Manager</span>
        </div>

        <nav style={{ padding: "4px 8px", display: "flex", flexDirection: "column", gap: 2 }}>
          {NAV.map((item) => {
            const on = item.name === active;
            const badge = item.badge?.();
            return (
              <button
                key={item.name}
                onClick={() => !on && nav.push(item.name)}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 9,
                  width: "100%",
                  padding: "7px 9px",
                  borderRadius: T.rBtn,
                  border: "1px solid transparent",
                  background: on ? T.bg : "transparent",
                  boxShadow: on ? "0 1px 2px rgba(0,0,0,.04)" : undefined,
                  borderColor: on ? T.border : "transparent",
                  color: on ? T.fg : T.mutedFg,
                  fontSize: fs.body,
                  fontWeight: on ? 500 : 400,
                  cursor: on ? "default" : "pointer",
                  textAlign: "left",
                }}
              >
                <Icon name={item.icon} size={15} />
                <span style={{ flex: 1 }}>{item.name}</span>
                {badge && (
                  <span
                    style={{
                      fontSize: fs.badge,
                      color: T.mutedFg,
                      fontFamily: T.mono,
                    }}
                  >
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div style={{ flex: 1 }} />

        <div style={{ padding: "12px 16px", borderTop: "1px solid " + T.border }}>
          <div style={{ fontSize: fs.badge, color: T.mutedFg, marginBottom: 3 }}>当前仓库</div>
          <div
            style={{
              fontFamily: T.mono,
              fontSize: fs.aux,
              color: T.fg,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
            title={STORE_PATH}
          >
            {STORE_PATH}
          </div>
        </div>
      </aside>

      {/* 右侧内容 */}
      <main style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", position: "relative" }}>
        {/* 页头右侧留出 360px：效果图画布右上角固定着状态切换工具条，
            避让后才不会遮住操作按钮。真实产品中按钮直接贴右边缘。 */}
        <header
          style={{
            display: "flex",
            alignItems: "center",
            gap: 12,
            padding: "16px 360px 16px 24px",
            borderBottom: "1px solid " + T.border,
            flexShrink: 0,
          }}
        >
          <div style={{ minWidth: 0, flexShrink: 0 }}>
            <div style={{ fontSize: fs.title, fontWeight: 600, lineHeight: "26px" }}>{title}</div>
            {subtitle && (
              <div style={{ fontSize: fs.aux, color: T.mutedFg, marginTop: 2 }}>{subtitle}</div>
            )}
          </div>
          <div style={{ flex: 1 }} />
          {actions}
        </header>

        <div style={{ flex: 1, minHeight: 0, overflow: "hidden", display: "flex" }}>{children}</div>

        {overlay}
      </main>
    </div>
  );
}
