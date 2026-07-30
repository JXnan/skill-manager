import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { listen } from "@tauri-apps/api/event";
import { api, errMsg, type Bootstrap } from "./api";

/* ------------------------------------------------------------------ *
 *  页面导航
 * ------------------------------------------------------------------ */

export type Page = "仓库" | "链接矩阵" | "发现" | "散落 skill" | "设置";

const NavCtx = createContext<{ page: Page; go: (p: Page) => void }>({
  page: "仓库",
  go: () => {},
});
export const useNav = () => useContext(NavCtx);

/* ------------------------------------------------------------------ *
 *  CLI 日志
 *
 *  日志抽屉挂在应用外壳上而不是各个页面里：`cli-log` 是全局事件，
 *  入库跑到一半切到别的页面，输出不该跟着页面卸载一起丢掉。
 * ------------------------------------------------------------------ */

type LogApi = {
  lines: string[];
  open: boolean;
  running: boolean;
  start: (first?: string) => void;
  push: (line: string) => void;
  finish: () => void;
  setOpen: (v: boolean) => void;
};

const LogCtx = createContext<LogApi>({
  lines: [],
  open: false,
  running: false,
  start: () => {},
  push: () => {},
  finish: () => {},
  setOpen: () => {},
});
export const useLog = () => useContext(LogCtx);

/* ------------------------------------------------------------------ *
 *  轻量提示（错误必须看得见，不能只落在 console 里）
 * ------------------------------------------------------------------ */

export type Toast = { id: number; text: string; tone: "ok" | "err" };
const ToastCtx = createContext<{ toasts: Toast[]; say: (t: string, tone?: "ok" | "err") => void }>({
  toasts: [],
  say: () => {},
});
export const useToast = () => useContext(ToastCtx);

/* ------------------------------------------------------------------ *
 *  全局概览：仓库路径、Node 状态、侧栏计数
 *
 *  这几项每个页面都要用（页头副标题、侧栏徽章），且任何写操作后都可能变，
 *  所以放在外壳一层统一取，页面用 refresh() 通知刷新。
 * ------------------------------------------------------------------ */

export type AppData = {
  boot: Bootstrap | null;
  bootError: string | null;
  counts: { store: number; scattered: number };
  refresh: () => void;
};

const AppCtx = createContext<AppData>({
  boot: null,
  bootError: null,
  counts: { store: 0, scattered: 0 },
  refresh: () => {},
});
export const useAppData = () => useContext(AppCtx);

export function Providers({ children }: { children: ReactNode }) {
  const [page, setPage] = useState<Page>("仓库");
  const [boot, setBoot] = useState<Bootstrap | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [counts, setCounts] = useState({ store: 0, scattered: 0 });
  const [appTick, setAppTick] = useState(0);
  const [lines, setLines] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const [running, setRunning] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);

  // Rust 侧 CLI 子进程的每一行输出
  useEffect(() => {
    const un = listen<string>("cli-log", (e) => setLines((l) => [...l, e.payload]));
    return () => {
      un.then((f) => f());
    };
  }, []);

  const say = useCallback((text: string, tone: "ok" | "err" = "ok") => {
    const id = nextId.current++;
    setToasts((t) => [...t, { id, text, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tone === "err" ? 7000 : 3500);
  }, []);

  const log = useMemo<LogApi>(
    () => ({
      lines,
      open,
      running,
      setOpen,
      start: (first?: string) => {
        setLines(first ? [first] : []);
        setOpen(true);
        setRunning(true);
      },
      push: (line: string) => setLines((l) => [...l, line]),
      finish: () => setRunning(false),
    }),
    [lines, open, running]
  );

  useEffect(() => {
    let alive = true;
    api
      .bootstrap()
      .then((b) => {
        if (!alive) return;
        setBoot(b);
        setBootError(null);
      })
      .catch((e) => alive && setBootError(errMsg(e)));
    // 计数取不到不该拖垮整个界面——仓库还没建时这两个调用本来就会失败
    Promise.allSettled([api.listStoreSkills(), api.listScattered()]).then(([s, sc]) => {
      if (!alive) return;
      setCounts({
        store: s.status === "fulfilled" ? s.value.length : 0,
        scattered: sc.status === "fulfilled" ? sc.value.items.length : 0,
      });
    });
    return () => {
      alive = false;
    };
  }, [appTick]);

  const nav = useMemo(() => ({ page, go: setPage }), [page]);
  const toast = useMemo(() => ({ toasts, say }), [toasts, say]);
  const appData = useMemo<AppData>(
    () => ({ boot, bootError, counts, refresh: () => setAppTick((t) => t + 1) }),
    [boot, bootError, counts]
  );

  return (
    <NavCtx.Provider value={nav}>
      <AppCtx.Provider value={appData}>
        <LogCtx.Provider value={log}>
          <ToastCtx.Provider value={toast}>{children}</ToastCtx.Provider>
        </LogCtx.Provider>
      </AppCtx.Provider>
    </NavCtx.Provider>
  );
}

/** 简易的「取数 + 加载态 + 错误态」钩子。三个页面都要这套，抽出来省得各写一遍。 */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    fn()
      .then((d) => alive && setData(d))
      .catch((e) => alive && setError(typeof e === "string" ? e : String(e)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);

  return { data, loading, error, reload: () => setTick((t) => t + 1), setData };
}
