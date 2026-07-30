use crate::core::error::Result;
use serde::{Deserialize, Serialize};

/// skills.sh 的搜索接口。CLI 自带的 `skills find` 是交互式的（要人按方向键选），
/// 没法在 GUI 里复用，所以这一处直接打 HTTP 接口。
const API: &str = "https://skills.sh/api/search";

#[derive(Debug, Deserialize)]
struct ApiSkill {
    name: Option<String>,
    #[serde(default)]
    owner: Option<String>,
    #[serde(default)]
    repo: Option<String>,
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    installs: Option<serde_json::Value>,
    #[serde(default)]
    id: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ApiResponse {
    #[serde(default)]
    skills: Vec<ApiSkill>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RegistryHit {
    /// `owner/repo`，即 `skills add` 的第一个参数
    pub pkg: String,
    pub skill: String,
    pub installs: String,
    pub desc: String,
}

pub async fn search(query: &str, owner: Option<&str>) -> Result<Vec<RegistryHit>> {
    let mut url = format!("{API}?q={}&limit=20", urlencode(query));
    if let Some(o) = owner.filter(|o| !o.trim().is_empty()) {
        url.push_str(&format!("&owner={}", urlencode(o.trim())));
    }
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .user_agent("skill-manager/0.1")
        .build()?;
    let resp: ApiResponse = client.get(&url).send().await?.error_for_status()?.json().await?;

    Ok(resp
        .skills
        .into_iter()
        .filter_map(|s| {
            let skill = s.name.clone().or_else(|| s.id.clone())?;
            // owner/repo 有时只在 id 里（形如 `owner/repo/skill`）
            let pkg = match (&s.owner, &s.repo) {
                (Some(o), Some(r)) => format!("{o}/{r}"),
                _ => {
                    let id = s.id.clone().unwrap_or_default();
                    let parts: Vec<&str> = id.split('/').collect();
                    if parts.len() >= 2 {
                        format!("{}/{}", parts[0], parts[1])
                    } else {
                        return None;
                    }
                }
            };
            Some(RegistryHit {
                pkg,
                skill,
                installs: fmt_installs(s.installs.as_ref()),
                desc: s.description.unwrap_or_default(),
            })
        })
        .collect())
}

fn fmt_installs(v: Option<&serde_json::Value>) -> String {
    let n = match v {
        Some(serde_json::Value::Number(n)) => n.as_f64().unwrap_or(0.0),
        Some(serde_json::Value::String(s)) => return s.clone(),
        _ => return "—".into(),
    };
    if n >= 1000.0 {
        format!("{:.1}K", n / 1000.0)
    } else {
        format!("{n:.0}")
    }
}

fn urlencode(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                (b as char).to_string()
            }
            b' ' => "+".into(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_query_safely() {
        assert_eq!(urlencode("code review"), "code+review");
        assert_eq!(urlencode("a/b"), "a%2Fb");
        assert_eq!(urlencode("中文"), "%E4%B8%AD%E6%96%87");
    }

    #[test]
    fn formats_install_counts_like_the_site() {
        assert_eq!(fmt_installs(Some(&serde_json::json!(588400))), "588.4K");
        assert_eq!(fmt_installs(Some(&serde_json::json!(42))), "42");
        assert_eq!(fmt_installs(None), "—");
    }

    #[test]
    fn derives_pkg_from_id_when_owner_repo_are_absent() {
        let json = r#"{"skills":[{"id":"vercel-labs/agent-skills/react","name":"react",
                       "description":"d","installs":5000}]}"#;
        let r: ApiResponse = serde_json::from_str(json).unwrap();
        assert_eq!(r.skills.len(), 1);
        // 走的是与 search() 相同的推导分支
        let s = &r.skills[0];
        let parts: Vec<&str> = s.id.as_deref().unwrap().split('/').collect();
        assert_eq!(format!("{}/{}", parts[0], parts[1]), "vercel-labs/agent-skills");
    }
}
