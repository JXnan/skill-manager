import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";

// react-grab：dev 模式下加载。浏览器中 hover 元素 + ⌘C/Ctrl+C 即可复制
// 元素及组件栈、源码位置，粘贴给 AI 指定要修改的元素。
if (import.meta.env.DEV) {
  import("react-grab");
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
