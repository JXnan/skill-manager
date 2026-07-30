import { AppShell } from "./components/AppShell";
import { Btn, EmptyState, Icon, T, fs } from "./components/ui";
import { Providers, useAppData, useNav } from "./lib/shell";
import Library from "./screens/Library";
import Matrix from "./screens/Matrix";
import Discover from "./screens/Discover";
import Scattered from "./screens/Scattered";
import Settings from "./screens/Settings";

const SCREENS = {
  仓库: Library,
  链接矩阵: Matrix,
  发现: Discover,
  "散落 skill": Scattered,
  设置: Settings,
} as const;

function Router() {
  const { page } = useNav();
  const { boot, bootError } = useAppData();

  // 启动信息拿不到说明后端出了大问题，此时任何页面都没法正常渲染
  if (bootError)
    return (
      <AppShell title="Skill Manager">
        <EmptyState
          icon="alert"
          tone="danger"
          title="应用启动失败"
          desc={<span style={{ fontFamily: T.mono, fontSize: fs.aux }}>{bootError}</span>}
          actions={
            <Btn variant="primary" onClick={() => location.reload()}>
              <Icon name="refresh" size={15} color={T.primaryFg} />
              重新加载
            </Btn>
          }
        />
      </AppShell>
    );

  if (!boot) return <div style={{ height: "100vh", background: T.bg }} />;

  const Screen = SCREENS[page];
  return <Screen />;
}

export default function App() {
  return (
    <Providers>
      <Router />
    </Providers>
  );
}
