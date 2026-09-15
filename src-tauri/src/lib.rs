pub mod commands;
pub mod core;
pub mod state;

use tauri::Manager;

/// agent 目录映射随二进制一起编译进来。
/// 用 include_str! 而不是运行时读 resources：少一处「文件找不到」的失败路径，
/// 且这张表本来就跟着版本走，不需要热更新。
const AGENTS_JSON: &str = include_str!("../resources/agents.json");

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let config_dir = app.path().app_config_dir()?;
            let app_data = app.path().app_data_dir()?;
            let state = state::AppState::new(AGENTS_JSON, config_dir, app_data)
                .map_err(|e| std::io::Error::other(e.to_string()))?;
            app.manage(state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::bootstrap,
            commands::init_store,
            commands::set_store_path,
            commands::set_node_path,
            commands::set_managed_agents,
            commands::projects_add,
            commands::projects_remove,
            commands::project_dir_count,
            commands::list_store_skills,
            commands::list_backrefs,
            commands::delete_skill,
            commands::update_skill,
            commands::update_all,
            commands::matrix_state,
            commands::apply_matrix,
            commands::search_registry,
            commands::acquire_skill,
            commands::list_scattered,
            commands::migrate_scattered,
            commands::clean_dangling,
        ])
        .run(tauri::generate_context!())
        .expect("启动 Skill Manager 失败");
}
