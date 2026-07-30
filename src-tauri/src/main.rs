// 打包后的 macOS 应用不要额外弹一个控制台窗口
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    skill_manager_lib::run()
}
