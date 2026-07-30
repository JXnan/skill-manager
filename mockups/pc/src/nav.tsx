import { createContext, useContext } from "react";

// 移动端应用内跳转：页面组件用 useNav() 拿到 push/back，模拟真实 App 的页面流转。
// 由 App.tsx 的 NavContext.Provider 提供实现。
export type Nav = {
  /** 跳转到注册表中的页面，可携带参数（如列表项数据） */
  push: (screen: string, params?: unknown) => void;
  /** 返回上一页 */
  back: () => void;
  canGoBack: boolean;
  /** push 时携带的参数 */
  params?: unknown;
};

export const NavContext = createContext<Nav>({
  push: () => {},
  back: () => {},
  canGoBack: false,
});

export const useNav = () => useContext(NavContext);
