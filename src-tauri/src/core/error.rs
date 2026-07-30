use serde::Serialize;

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("{0}")]
    Io(String),

    #[error("目标目录下已存在同名真实目录 {0}，这是未纳管的实体，请到「散落 skill」页迁移它")]
    Conflict(String),

    #[error("{0} 在 {1} 的副本与仓库实体已不一致，切换方式会覆盖其中一边。请先「用仓库版本覆盖本地」或移除它")]
    Diverged(String, String),

    #[error("拒绝删除 {0}：它是真实目录而不是本工具创建的软链接或副本")]
    RefuseDeleteRealDir(String),

    #[error("仓库里没有名为 {0} 的 skill")]
    NoSuchSkill(String),

    #[error("仓库里已存在名为 {0} 的 skill，请改名入库")]
    NameTaken(String),

    #[error("未找到 Node。从访达启动的应用只继承最小 PATH，读不到 nvm 装的 node——请到设置里手动指定 node 可执行文件路径")]
    NodeNotFound,

    #[error("skills CLI 执行失败：{0}")]
    Cli(String),

    #[error("{0}")]
    Other(String),
}

impl From<std::io::Error> for Error {
    fn from(e: std::io::Error) -> Self {
        Error::Io(e.to_string())
    }
}

impl From<serde_json::Error> for Error {
    fn from(e: serde_json::Error) -> Self {
        Error::Other(format!("JSON 解析失败：{e}"))
    }
}

impl From<reqwest::Error> for Error {
    fn from(e: reqwest::Error) -> Self {
        Error::Other(format!("网络请求失败：{e}"))
    }
}

/// tauri 命令的错误必须可序列化，这里统一压成一条给用户看的中文消息。
impl Serialize for Error {
    fn serialize<S: serde::Serializer>(&self, s: S) -> std::result::Result<S::Ok, S::Error> {
        s.serialize_str(&self.to_string())
    }
}

pub type Result<T> = std::result::Result<T, Error>;

/// 给 io 错误补上出错的路径——`No such file or directory` 本身没有定位价值。
pub trait IoContext<T> {
    fn ctx(self, what: &str) -> Result<T>;
}

impl<T> IoContext<T> for std::io::Result<T> {
    fn ctx(self, what: &str) -> Result<T> {
        self.map_err(|e| Error::Io(format!("{what}：{e}")))
    }
}
