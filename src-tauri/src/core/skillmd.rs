use std::path::Path;

/// SKILL.md 的 frontmatter 里我们只关心 name / description 两个标量。
/// 为这点需求引入完整 YAML 解析器不值当，这里手写一个够用的读取器：
/// 支持单行标量（可带引号）与 `>-` / `|` 折叠块。
#[derive(Debug, Default, Clone)]
pub struct SkillMd {
    pub name: Option<String>,
    pub description: Option<String>,
}

pub fn parse(text: &str) -> SkillMd {
    let mut out = SkillMd::default();
    let mut lines = text.lines();

    // frontmatter 必须以 --- 起始，否则视为没有元数据
    match lines.next() {
        Some(l) if l.trim() == "---" => {}
        _ => return out,
    }

    let body: Vec<&str> = lines.take_while(|l| l.trim() != "---").collect();
    let mut i = 0;
    while i < body.len() {
        let line = body[i];
        i += 1;
        let Some((key, rest)) = line.split_once(':') else { continue };
        // 只认顶层键，缩进的行属于上一个键的值
        if key.starts_with(char::is_whitespace) {
            continue;
        }
        let key = key.trim().to_lowercase();
        if key != "name" && key != "description" {
            continue;
        }
        let rest = rest.trim();

        let value = if rest == ">" || rest == ">-" || rest == "|" || rest == "|-" {
            // 折叠块：收集后续所有缩进行
            let mut parts: Vec<String> = Vec::new();
            while i < body.len() {
                let l = body[i];
                if l.trim().is_empty() {
                    i += 1;
                    continue;
                }
                if !l.starts_with(char::is_whitespace) {
                    break;
                }
                parts.push(l.trim().to_string());
                i += 1;
            }
            parts.join(" ")
        } else {
            unquote(rest)
        };

        if value.is_empty() {
            continue;
        }
        match key.as_str() {
            "name" => out.name = Some(value),
            "description" => out.description = Some(value),
            _ => {}
        }
    }
    out
}

fn unquote(s: &str) -> String {
    let s = s.trim();
    for q in ['"', '\''] {
        if s.len() >= 2 && s.starts_with(q) && s.ends_with(q) {
            return s[1..s.len() - 1].replace(&format!("\\{q}"), &q.to_string());
        }
    }
    s.to_string()
}

/// 读取 `<skill>/SKILL.md`；文件缺失或读不出来都退化为空元数据，不算错误——
/// 用户手工放进来的目录不一定规范，不该因此让整个列表加载失败。
pub fn read(skill_dir: &Path) -> SkillMd {
    std::fs::read_to_string(skill_dir.join("SKILL.md"))
        .map(|t| parse(&t))
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_plain_frontmatter() {
        let md = parse("---\nname: android-adb\ndescription: 通过 adb 驱动设备\n---\n# 正文\n");
        assert_eq!(md.name.as_deref(), Some("android-adb"));
        assert_eq!(md.description.as_deref(), Some("通过 adb 驱动设备"));
    }

    #[test]
    fn strips_quotes_and_reads_folded_block() {
        let md = parse("---\nname: \"quoted-name\"\ndescription: >-\n  第一行\n  第二行\n---\n");
        assert_eq!(md.name.as_deref(), Some("quoted-name"));
        assert_eq!(md.description.as_deref(), Some("第一行 第二行"));
    }

    #[test]
    fn no_frontmatter_yields_empty() {
        let md = parse("# 只是一个普通 markdown\n");
        assert!(md.name.is_none() && md.description.is_none());
    }

    #[test]
    fn description_containing_colon_is_not_truncated() {
        let md = parse("---\ndescription: 用法: 先跑测试\n---\n");
        assert_eq!(md.description.as_deref(), Some("用法: 先跑测试"));
    }
}
