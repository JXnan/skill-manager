import { useMemo, useState, type ComponentType } from "react";
import { NavContext } from "./nav";
import {
  ScreenStateProvider,
  StateSwitcherBar,
  type StatesMode,
} from "./state-switcher";

// ---- 页面注册表 ----------------------------------------------------------
// 每新增一个页面：在 src/screens/ 下建组件文件，然后在这里登记一行。
// Web/PC 不套设备模版；一次只显示当前页面，首个页面为启动页；
// 页面间用 useNav().push("页面名", 参数) / back() 真实跳转（同移动端）。
// 硬性规则：画布上除效果图外不得渲染任何其他 UI（无切换器/标签/说明文字）。
import Library from "./screens/Library";
import Matrix from "./screens/Matrix";
import Discover from "./screens/Discover";
import Scattered from "./screens/Scattered";
import Settings from "./screens/Settings";

type Screen = {
  name: string;
  component: ComponentType;
  /** 应用型整屏页面（内部自滚动，如带侧栏的客户端布局）设为 true，固定为一屏高 */
  fullViewport?: boolean;
  /**
   * 数据驱动的页面状态（加载中/空数据/加载失败等），由画布右上角的
   * 状态切换工具条切换，页面内用 useScreenState().is("状态名") 分支渲染。
   * 只有正常态的页面不声明；弹层/折叠等交互触发的效果不得声明为状态。
   * 桌面端单页多区域 loading 用 statesMode: "multi" 声明多个独立开关
   * （如 states: ["列表加载", "详情加载"]），每个开关控制一个区域。
   */
  states?: string[];
  /** exclusive（默认）互斥单选；multi 各开关独立开合（多区域 loading） */
  statesMode?: StatesMode;
};

const screens: Screen[] = [
  {
    name: "仓库",
    component: Library,
    fullViewport: true,
    states: ["加载中", "空库", "库未初始化", "扫描失败"],
  },
  {
    name: "链接矩阵",
    component: Matrix,
    fullViewport: true,
    states: ["加载中", "库为空", "无可用目标"],
  },
  {
    name: "发现",
    component: Discover,
    fullViewport: true,
    states: ["初始未搜索", "搜索中", "无结果", "网络失败"],
  },
  {
    name: "散落 skill",
    component: Scattered,
    fullViewport: true,
    states: ["扫描中", "无散落"],
  },
  {
    name: "设置",
    component: Settings,
    fullViewport: true,
    states: ["Node 未找到"],
  },
];
// -------------------------------------------------------------------------

export default function App() {
  const [stack, setStack] = useState<{ name: string; params?: unknown }[]>([
    { name: screens[0]?.name ?? "" },
  ]);
  const top = stack[stack.length - 1];
  const screen = screens.find((s) => s.name === top?.name) ?? screens[0];

  // 当前页面激活的状态（正常态为空数组）；页面跳转时复位为正常
  const [activeStates, setActiveStates] = useState<string[]>([]);

  const nav = useMemo(
    () => ({
      push: (name: string, params?: unknown) => {
        setActiveStates([]);
        setStack((st) => [...st, { name, params }]);
      },
      back: () => {
        setActiveStates([]);
        setStack((st) => (st.length > 1 ? st.slice(0, -1) : st));
      },
      canGoBack: stack.length > 1,
      params: top?.params,
    }),
    [stack, top]
  );

  if (!screen) return null;
  return (
    <NavContext.Provider value={nav}>
      {/* 状态切换工具条：效果图之外画布上唯一允许的额外 UI */}
      <StateSwitcherBar
        states={screen.states}
        mode={screen.statesMode}
        active={activeStates}
        onChange={setActiveStates}
      />
      <ScreenStateProvider active={activeStates}>
        <div
          style={
            screen.fullViewport
              ? { height: "100vh", overflow: "hidden", background: "#fff" }
              : { minHeight: "100vh", background: "#fff" }
          }
        >
          {/* key 保证跳转/切换状态后页面以全新状态挂载 */}
          <screen.component
            key={`${stack.length}-${screen.name}-${activeStates.join("|")}`}
          />
        </div>
      </ScreenStateProvider>
    </NavContext.Provider>
  );
}
