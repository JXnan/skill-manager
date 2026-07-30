import { createContext, useContext, type ReactNode } from "react";

// ---- 页面状态上下文 ------------------------------------------------------
// 用于展示同一页面在不同数据下的形态（加载中 / 空数据 / 加载失败等）。
// 页面组件内：const s = useScreenState(); s.is("加载中") 分支渲染对应状态。
// 状态由画布上的 StateSwitcherBar 悬浮工具条切换，工具条与效果图 DOM 完全隔离。
// 注意：弹层、折叠、内容切换等由应用内按钮/组件触发的效果不属于页面状态，
// 必须继续用页面内真实交互触发，不得声明为 states。

export type StatesMode = "exclusive" | "multi";

const ScreenStateContext = createContext<string[]>([]);

export function ScreenStateProvider({
  active,
  children,
}: {
  active: string[];
  children: ReactNode;
}) {
  return (
    <ScreenStateContext.Provider value={active}>
      {children}
    </ScreenStateContext.Provider>
  );
}

export function useScreenState() {
  const active = useContext(ScreenStateContext);
  return {
    /** 当前激活的状态名列表（正常态为空数组） */
    active,
    /** 指定状态是否激活 */
    is: (name: string) => active.includes(name),
    /** 是否正常态（无任何状态激活） */
    isNormal: active.length === 0,
  };
}

// ---- 状态切换悬浮工具条 --------------------------------------------------
// 固定在画布右上角，位于效果图与设备模版之外（避开 react-grab 底部悬浮条）。
// 页面未声明 states 时不渲染（只有正常态的页面没有开关）。
// exclusive（默认）：正常/各状态互斥单选，适合整页状态。
// multi：各开关独立开合，可同时开多个（PC/Web 多区域 loading），"正常"一键复位。

export function StateSwitcherBar({
  states,
  mode = "exclusive",
  active,
  onChange,
}: {
  states?: string[];
  mode?: StatesMode;
  active: string[];
  onChange: (next: string[]) => void;
}) {
  if (!states || states.length === 0) return null;

  const toggle = (name: string) => {
    if (mode === "multi") {
      onChange(
        active.includes(name)
          ? active.filter((s) => s !== name)
          : [...active, name]
      );
    } else {
      onChange(active.includes(name) ? [] : [name]);
    }
  };

  const btn = (label: string, isOn: boolean, onClick: () => void) => (
    <button
      key={label}
      onClick={onClick}
      style={{
        border: "none",
        borderRadius: 999,
        padding: "4px 12px",
        fontSize: 12,
        lineHeight: "18px",
        cursor: "pointer",
        background: isOn ? "#fff" : "transparent",
        color: isOn ? "#111" : "#e5e5e5",
        fontWeight: isOn ? 600 : 400,
        transition: "background .15s",
      }}
    >
      {label}
    </button>
  );

  return (
    <div
      style={{
        position: "fixed",
        top: 12,
        right: 12,
        zIndex: 2147483000,
        display: "flex",
        gap: 2,
        alignItems: "center",
        padding: 4,
        borderRadius: 999,
        background: "rgba(20,20,20,.92)",
        boxShadow: "0 4px 16px rgba(0,0,0,.25)",
      }}
    >
      {btn("正常", active.length === 0, () => onChange([]))}
      {states.map((s) => btn(s, active.includes(s), () => toggle(s)))}
    </div>
  );
}
