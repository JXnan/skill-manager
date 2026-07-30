import type { ReactNode } from "react";
import { Icon, Keyframes, LogDrawer, T, fs } from "./ui";
import { useAppData, useLog, useNav, useToast, type Page } from "../lib/shell";

const NAV: { name: Page; icon: string }[] = [
  { name: "仓库", icon: "box" },
  { name: "链接矩阵", icon: "grid" },
  { name: "发现", icon: "search" },
  { name: "散落 skill", icon: "scatter" },
  { name: "设置", icon: "gear" },
];

export function AppShell({
  title,
  subtitle,
  actions,
  children,
  overlay,
}: {
  title: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  /** 弹层/对话框等页内浮层，相对内容区绝对定位 */
  overlay?: ReactNode;
}) {
  const { page, go } = useNav();
  const log = useLog();
  const { toasts } = useToast();
  const { boot, counts } = useAppData();

  const badges: Partial<Record<Page, number>> = {
    仓库: counts.store,
    "散落 skill": counts.scattered,
  };
  const storePath = boot?.storePath;

  return (
    <div style={{ display: "flex", height: "100vh", background: T.bg, color: T.fg }}>
      <Keyframes />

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
        <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "16px 16px 12px" }}>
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
            const on = item.name === page;
            const badge = badges?.[item.name];
            return (
              <button
                key={item.name}
                onClick={() => !on && go(item.name)}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 9,
                  width: "100%",
                  padding: "7px 9px",
                  borderRadius: T.rBtn,
                  border: "1px solid " + (on ? T.border : "transparent"),
                  background: on ? T.bg : "transparent",
                  boxShadow: on ? "0 1px 2px rgba(0,0,0,.04)" : undefined,
                  color: on ? T.fg : T.mutedFg,
                  fontSize: fs.body,
                  fontWeight: on ? 500 : 400,
                  cursor: on ? "default" : "pointer",
                  textAlign: "left",
                }}
              >
                <Icon name={item.icon} size={15} />
                <span style={{ flex: 1 }}>{item.name}</span>
                {badge !== undefined && badge > 0 && (
                  <span style={{ fontSize: fs.badge, color: T.mutedFg, fontFamily: T.mono }}>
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
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
            title={storePath}
          >
            {storePath ?? "—"}
          </div>
        </div>
      </aside>

      <main style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", position: "relative" }}>
        <header
          style={{
            display: "flex",
            alignItems: "center",
            gap: 12,
            padding: "16px 24px",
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

        {log.open && (
          <LogDrawer lines={log.lines} running={log.running} onClose={() => log.setOpen(false)} />
        )}

        {/* 提示条。错误停留更久，且用红色边框——失败必须显眼 */}
        {toasts.length > 0 && (
          <div
            style={{
              position: "absolute",
              right: 20,
              bottom: log.open ? 228 : 20,
              display: "flex",
              flexDirection: "column",
              gap: 8,
              zIndex: 80,
              maxWidth: 460,
            }}
          >
            {toasts.map((t) => (
              <div
                key={t.id}
                style={{
                  display: "flex",
                  gap: 8,
                  padding: "10px 13px",
                  borderRadius: T.rBtn,
                  fontSize: fs.aux,
                  lineHeight: 1.6,
                  background: t.tone === "err" ? "#fef2f2" : T.bg,
                  border: "1px solid " + (t.tone === "err" ? "#fecaca" : T.border),
                  color: t.tone === "err" ? "#7f1d1d" : T.fg,
                  boxShadow: "0 8px 24px rgba(0,0,0,.12)",
                }}
              >
                <Icon
                  name={t.tone === "err" ? "alert" : "check"}
                  size={15}
                  color={t.tone === "err" ? T.destructive : T.success}
                  style={{ marginTop: 1 }}
                />
                <span>{t.text}</span>
              </div>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
