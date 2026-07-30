import type { CSSProperties, ReactNode } from "react";

// 风格 token —— 严格取自 mockups/STYLE.md，不要在页面里另造颜色/圆角
export const T = {
  primary: "#18181b",
  primaryFg: "#fafafa",
  bg: "#ffffff",
  sidebar: "#fafafa",
  fg: "#09090b",
  muted: "#f4f4f5",
  mutedFg: "#71717a",
  border: "#e4e4e7",
  destructive: "#ef4444",
  warning: "#f59e0b",
  success: "#16a34a",
  info: "#2563eb", // 复制安装方式的标识色
  rCard: 12,
  rBtn: 8,
  rBadge: 6,
  mono: 'ui-monospace, SFMono-Regular, Menlo, monospace',
};

export const fs = { title: 20, section: 15, body: 14, aux: 12.5, badge: 11.5 };

/* ---------- 图标：一律内联 SVG，1.5px 线性描边 ---------- */
const paths: Record<string, string> = {
  box: "M3 7l9-4 9 4v10l-9 4-9-4V7z M3 7l9 4 9-4 M12 11v10",
  grid: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  search: "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z M21 21l-4.3-4.3",
  scatter: "M5 5h4v4H5zM15 4h5v5h-5zM4 15h5v5H4zM14 14h6v6h-6z",
  gear: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2v.2a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.6 1.7 1.7 0 0 0-1.9.4l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0-1.2-2.9H3a2 2 0 1 1 0-4h.1A1.7 1.7 0 0 0 4.7 8a1.7 1.7 0 0 0-.4-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V2a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 2.9 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V8a1.7 1.7 0 0 0 1.5 1H22a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z",
  link: "M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7 M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7",
  copy: "M9 9h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V10a1 1 0 0 1 1-1z M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1",
  diverge: "M6 3v6a4 4 0 0 0 4 4h8 M6 21v-6 M15 10l3 3-3 3",
  swap: "M7 4L4 7l3 3 M4 7h12a4 4 0 0 1 0 8h-1 M17 20l3-3-3-3 M20 17H8",
  unlink: "M18.8 13.2l1.7-1.7a5 5 0 0 0-7-7l-1.7 1.7 M5.2 10.8L3.5 12.5a5 5 0 0 0 7 7l1.7-1.7 M2 2l20 20",
  check: "M20 6L9 17l-5-5",
  x: "M18 6L6 18M6 6l12 12",
  chevronDown: "M6 9l6 6 6-6",
  chevronRight: "M9 6l6 6-6 6",
  refresh: "M21 12a9 9 0 1 1-3-6.7L21 8 M21 3v5h-5",
  trash: "M3 6h18 M8 6V4h8v2 M19 6l-1 14H6L5 6 M10 11v6M14 11v6",
  folder: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z",
  alert: "M12 9v4 M12 17h.01 M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z",
  download: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4 M7 10l5 5 5-5 M12 15V3",
  external: "M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6 M15 3h6v6 M10 14L21 3",
  terminal: "M4 17l6-6-6-6 M12 19h8",
  plus: "M12 5v14M5 12h14",
  arrowRight: "M5 12h14M12 5l7 7-7 7",
  inbox: "M22 12h-6l-2 3h-4l-2-3H2 M5.5 5.6L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.5-6.4A2 2 0 0 0 16.7 4H7.3a2 2 0 0 0-1.8 1.6z",
};

export function Icon({
  name,
  size = 16,
  color = "currentColor",
  style,
}: {
  name: keyof typeof paths | string;
  size?: number;
  color?: string;
  style?: CSSProperties;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ flexShrink: 0, ...style }}
      aria-hidden
    >
      {(paths[name] ?? "").split(" M").map((d, i) => (
        <path key={i} d={i === 0 ? d : "M" + d} />
      ))}
    </svg>
  );
}

/* ---------- 按钮 ---------- */
type BtnProps = {
  children: ReactNode;
  variant?: "primary" | "default" | "ghost" | "danger";
  size?: "sm" | "md";
  disabled?: boolean;
  onClick?: () => void;
  style?: CSSProperties;
  title?: string;
};

export function Btn({
  children,
  variant = "default",
  size = "md",
  disabled,
  onClick,
  style,
  title,
}: BtnProps) {
  const base: CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    borderRadius: T.rBtn,
    fontSize: size === "sm" ? fs.aux : fs.body,
    fontWeight: 500,
    padding: size === "sm" ? "5px 10px" : "8px 14px",
    cursor: disabled ? "not-allowed" : "pointer",
    opacity: disabled ? 0.5 : 1,
    whiteSpace: "nowrap",
    transition: "background .12s, border-color .12s",
  };
  const variants: Record<string, CSSProperties> = {
    primary: { background: T.primary, color: T.primaryFg, border: "1px solid " + T.primary },
    default: { background: T.bg, color: T.fg, border: "1px solid " + T.border },
    ghost: { background: "transparent", color: T.mutedFg, border: "1px solid transparent" },
    danger: { background: T.bg, color: T.destructive, border: "1px solid " + T.border },
  };
  return (
    <button
      title={title}
      disabled={disabled}
      onClick={onClick}
      style={{ ...base, ...variants[variant], ...style }}
    >
      {children}
    </button>
  );
}

/* ---------- 徽章 ---------- */
export function Badge({
  children,
  tone = "muted",
}: {
  children: ReactNode;
  tone?: "muted" | "success" | "warning" | "danger" | "outline" | "info";
}) {
  const tones: Record<string, CSSProperties> = {
    muted: { background: T.muted, color: T.mutedFg, border: "1px solid transparent" },
    success: { background: "#f0fdf4", color: T.success, border: "1px solid #bbf7d0" },
    warning: { background: "#fffbeb", color: "#b45309", border: "1px solid #fde68a" },
    info: { background: "#eff6ff", color: T.info, border: "1px solid #bfdbfe" },
    danger: { background: "#fef2f2", color: T.destructive, border: "1px solid #fecaca" },
    outline: { background: "transparent", color: T.mutedFg, border: "1px solid " + T.border },
  };
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 4,
        padding: "1px 7px",
        borderRadius: T.rBadge,
        fontSize: fs.badge,
        fontWeight: 500,
        lineHeight: "18px",
        ...tones[tone],
      }}
    >
      {children}
    </span>
  );
}

/* ---------- 等宽路径文本 ---------- */
export function Path({ children, size = fs.aux }: { children: ReactNode; size?: number }) {
  return (
    <span style={{ fontFamily: T.mono, fontSize: size, color: T.mutedFg }}>{children}</span>
  );
}

/* ---------- 卡片 ---------- */
export function Card({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return (
    <div
      style={{
        background: T.bg,
        border: "1px solid " + T.border,
        borderRadius: T.rCard,
        ...style,
      }}
    >
      {children}
    </div>
  );
}

/* ---------- 空态 / 错误态 ---------- */
export function EmptyState({
  icon = "inbox",
  title,
  desc,
  actions,
  tone = "muted",
}: {
  icon?: string;
  title: string;
  desc?: ReactNode;
  actions?: ReactNode;
  tone?: "muted" | "danger";
}) {
  return (
    <div
      style={{
        // flex: 1 不能省。空态多数时候是 AppShell 内容区（一个 display:flex 的行容器）
        // 的直接子元素，不占满宽度的话它会按内容收缩并贴到左边——
        // 里面的 alignItems: center 只是在那个窄盒子内部居中，看起来就是整块偏左。
        // 加上之后在行容器里撑满宽度、在列容器（发现页）里撑满剩余高度，两种场景都居中。
        flex: 1,
        minWidth: 0,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: 12,
        padding: "80px 24px",
        textAlign: "center",
      }}
    >
      <div
        style={{
          width: 48,
          height: 48,
          borderRadius: T.rCard,
          background: tone === "danger" ? "#fef2f2" : T.muted,
          display: "grid",
          placeItems: "center",
        }}
      >
        <Icon name={icon} size={22} color={tone === "danger" ? T.destructive : T.mutedFg} />
      </div>
      <div style={{ fontSize: fs.section, fontWeight: 600 }}>{title}</div>
      {desc && (
        <div style={{ fontSize: fs.body, color: T.mutedFg, maxWidth: 460, lineHeight: 1.6 }}>
          {desc}
        </div>
      )}
      {actions && <div style={{ display: "flex", gap: 8, marginTop: 4 }}>{actions}</div>}
    </div>
  );
}

/* ---------- 骨架屏 ---------- */
export function Skeleton({ w = "100%", h = 14, r = 6 }: { w?: number | string; h?: number; r?: number }) {
  return (
    <div
      style={{
        width: w,
        height: h,
        borderRadius: r,
        background: "linear-gradient(90deg,#f4f4f5,#ececee,#f4f4f5)",
        backgroundSize: "200% 100%",
        animation: "sm-shimmer 1.4s ease-in-out infinite",
      }}
    />
  );
}

/* ---------- 页内对话框（相对页面根元素定位，不挂 body） ---------- */
export function Dialog({
  title,
  desc,
  children,
  footer,
  onClose,
  width = 520,
}: {
  title: string;
  desc?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  onClose: () => void;
  width?: number;
}) {
  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        background: "rgba(9,9,11,.35)",
        display: "grid",
        placeItems: "center",
        zIndex: 60,
      }}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width,
          maxWidth: "90%",
          maxHeight: "80%",
          overflow: "auto",
          background: T.bg,
          border: "1px solid " + T.border,
          borderRadius: T.rCard,
          boxShadow: "0 8px 24px rgba(0,0,0,.12)",
        }}
      >
        <div style={{ padding: "20px 20px 0" }}>
          <div style={{ fontSize: fs.section, fontWeight: 600 }}>{title}</div>
          {desc && (
            <div style={{ fontSize: fs.aux, color: T.mutedFg, marginTop: 6, lineHeight: 1.6 }}>
              {desc}
            </div>
          )}
        </div>
        {children && <div style={{ padding: "16px 20px 0" }}>{children}</div>}
        <div
          style={{
            display: "flex",
            justifyContent: "flex-end",
            gap: 8,
            padding: 20,
          }}
        >
          {footer}
        </div>
      </div>
    </div>
  );
}

/* ---------- 日志抽屉（页面内底部，非 body 挂载） ---------- */
export function LogDrawer({
  lines,
  running,
  onClose,
}: {
  lines: string[];
  running: boolean;
  onClose: () => void;
}) {
  return (
    <div
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: 0,
        height: 208,
        background: "#0b0b0d",
        borderTop: "1px solid #27272a",
        boxShadow: "0 -8px 24px rgba(0,0,0,.12)",
        display: "flex",
        flexDirection: "column",
        zIndex: 50,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: "8px 14px",
          borderBottom: "1px solid #27272a",
        }}
      >
        <Icon name="terminal" size={14} color="#a1a1aa" />
        <span style={{ fontSize: fs.aux, color: "#e4e4e7", fontWeight: 500 }}>
          npx skills 输出
        </span>
        {running && (
          <span
            style={{
              width: 8,
              height: 8,
              borderRadius: 999,
              background: T.success,
              animation: "sm-pulse 1s ease-in-out infinite",
            }}
          />
        )}
        <div style={{ flex: 1 }} />
        <button
          onClick={onClose}
          style={{
            background: "transparent",
            border: "none",
            cursor: "pointer",
            display: "grid",
            placeItems: "center",
            padding: 2,
          }}
          title="收起日志"
        >
          <Icon name="x" size={14} color="#a1a1aa" />
        </button>
      </div>
      <div
        style={{
          flex: 1,
          overflowY: "auto",
          padding: "10px 14px",
          fontFamily: T.mono,
          fontSize: 12,
          lineHeight: 1.7,
          color: "#d4d4d8",
        }}
      >
        {lines.map((l, i) => (
          <div key={i} style={{ color: l.startsWith("✓") ? "#4ade80" : l.startsWith("✗") ? "#f87171" : undefined }}>
            {l}
          </div>
        ))}
        {running && <div style={{ color: "#71717a" }}>▍</div>}
      </div>
    </div>
  );
}

/* ---------- 顶部细进度条 ---------- */
export function TopProgress() {
  return (
    <div style={{ position: "absolute", top: 0, left: 0, right: 0, height: 2, background: T.muted, zIndex: 70 }}>
      <div
        style={{
          height: "100%",
          width: "40%",
          background: T.primary,
          animation: "sm-indeterminate 1.1s ease-in-out infinite",
        }}
      />
    </div>
  );
}

/* ---------- 全局动画 keyframes ---------- */
export function Keyframes() {
  return (
    <style>{`
      @keyframes sm-shimmer { 0%{background-position:200% 0} 100%{background-position:-200% 0} }
      @keyframes sm-pulse { 0%,100%{opacity:1} 50%{opacity:.35} }
      @keyframes sm-indeterminate { 0%{transform:translateX(-100%)} 100%{transform:translateX(350%)} }
      @keyframes sm-spin { to { transform: rotate(360deg) } }
    `}</style>
  );
}

export function Spinner({ size = 14, color = T.mutedFg }: { size?: number; color?: string }) {
  return (
    <span
      style={{
        width: size,
        height: size,
        borderRadius: 999,
        border: `2px solid ${color}33`,
        borderTopColor: color,
        display: "inline-block",
        animation: "sm-spin .7s linear infinite",
      }}
    />
  );
}
