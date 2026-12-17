use base64::Engine as _;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::PathBuf;
use tauri::Manager;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CompletionRequest {
    provider: String,
    #[serde(default)]
    model: String,
    #[serde(default)]
    base_url: String,
    messages: Value,
    #[serde(default)]
    max_tokens: Option<u32>,
    #[serde(default)]
    temperature: Option<f64>,
    #[serde(default)]
    api_key: Option<String>,
}

#[derive(Debug, Serialize)]
struct ProviderKeyStatus {
    deepseek: bool,
    openrouter: bool,
}

#[derive(Debug, Deserialize)]
struct SourceRequest {
    url: String,
    filename: String,
}

#[derive(Debug, Serialize)]
struct SourceDownload {
    path: String,
    base64: String,
    bytes: usize,
}

fn sanitize_filename(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-') {
                c
            } else {
                '_'
            }
        })
        .collect();
    let trimmed = cleaned.trim_matches('.').trim_matches('_');
    let base = if trimmed.is_empty() { "source" } else { trimmed };
    if base.to_ascii_lowercase().ends_with(".pdf") {
        base.to_string()
    } else {
        format!("{base}.pdf")
    }
}

#[tauri::command]
async fn download_source(app: tauri::AppHandle, request: SourceRequest) -> Result<SourceDownload, String> {
    let url = request.url.trim();
    if !url.starts_with("http://") && !url.starts_with("https://") {
        return Err("Only http(s) source URLs can be downloaded.".to_string());
    }
    let filename = sanitize_filename(&request.filename);
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(120))
        .build()
        .map_err(|e| format!("Could not build HTTP client: {e}"))?;
    let response = client
        .get(url)
        .header("User-Agent", "LearningDigester/0.1.1")
        .send()
        .await
        .map_err(|e| format!("Source download failed: {e}"))?;
    let status = response.status();
    if !status.is_success() {
        return Err(format!("Source server returned {}", status.as_u16()));
    }
    let bytes = response
        .bytes()
        .await
        .map_err(|e| format!("Could not read source PDF: {e}"))?;
    if bytes.is_empty() {
        return Err("Source download was empty.".to_string());
    }
    let data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Could not resolve app data dir: {e}"))?;
    let sources_dir = data_dir.join("sources");
    std::fs::create_dir_all(&sources_dir).map_err(|e| format!("Could not create sources dir: {e}"))?;
    let target = sources_dir.join(&filename);
    std::fs::write(&target, &bytes).map_err(|e| format!("Could not save source PDF: {e}"))?;
    let encoded = base64::engine::general_purpose::STANDARD.encode(&bytes);
    Ok(SourceDownload {
        path: target.to_string_lossy().to_string(),
        base64: encoded,
        bytes: bytes.len(),
    })
}

fn env_var_for(provider: &str) -> &'static str {
    if provider.eq_ignore_ascii_case("openrouter") {
        "OPENROUTER_API_KEY"
    } else {
        "DEEPSEEK_API_KEY"
    }
}

fn parse_env_value(raw: &str, wanted: &str) -> Option<String> {
    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let Some(eq) = trimmed.find('=') else { continue };
        let key = trimmed[..eq].trim();
        if key != wanted {
            continue;
        }
        let mut value = trimmed[eq + 1..].trim().to_string();
        if (value.starts_with('"') && value.ends_with('"'))
            || (value.starts_with('\'') && value.ends_with('\''))
        {
            value = value[1..value.len() - 1].to_string();
        }
        if !value.is_empty() {
            return Some(value);
        }
    }
    None
}

fn load_env_key(wanted: &str) -> Option<String> {
    if let Ok(value) = std::env::var(wanted) {
        let trimmed = value.trim();
        if !trimmed.is_empty() {
            return Some(trimmed.to_string());
        }
    }
    let mut dirs: Vec<PathBuf> = Vec::new();
    if let Ok(cwd) = std::env::current_dir() {
        dirs.push(cwd);
    }
    if let Ok(exe) = std::env::current_exe() {
        let mut current = exe.parent().map(|p| p.to_path_buf());
        while let Some(dir) = current {
            dirs.push(dir.clone());
            current = dir.parent().map(|p| p.to_path_buf());
        }
    }
    for dir in dirs {
        let env_path = dir.join(".env");
        if let Ok(raw) = std::fs::read_to_string(&env_path) {
            if let Some(value) = parse_env_value(&raw, wanted) {
                return Some(value);
            }
        }
    }
    None
}

fn resolve_key(provider: &str, supplied: Option<&str>) -> Result<String, String> {
    if let Some(key) = supplied {
        let trimmed = key.trim();
        if !trimmed.is_empty() {
            return Ok(trimmed.to_string());
        }
    }
    load_env_key(env_var_for(provider))
        .ok_or_else(|| format!("No {} API key available in Settings, environment, or .env.", provider))
}

#[tauri::command]
fn set_fullscreen(window: tauri::WebviewWindow, enabled: bool) -> Result<(), String> {
    window
        .set_fullscreen(enabled)
        .map_err(|e| format!("Could not change fullscreen state: {e}"))
}

#[tauri::command]
fn provider_key_status() -> ProviderKeyStatus {
    ProviderKeyStatus {
        deepseek: load_env_key("DEEPSEEK_API_KEY").is_some(),
        openrouter: load_env_key("OPENROUTER_API_KEY").is_some(),
    }
}

#[tauri::command]
async fn chat_completion(request: CompletionRequest) -> Result<String, String> {
    let provider = if request.provider.eq_ignore_ascii_case("openrouter") {
        "openrouter"
    } else {
        "deepseek"
    };
    let api_key = resolve_key(provider, request.api_key.as_deref())?;
    let default_base = if provider == "openrouter" {
        "https://openrouter.ai/api/v1"
    } else {
        "https://api.deepseek.com"
    };
    let base_url = if request.base_url.trim().is_empty() {
        default_base.to_string()
    } else {
        request.base_url.trim().trim_end_matches('/').to_string()
    };
    let endpoint = if base_url.ends_with("/chat/completions") {
        base_url
    } else {
        format!("{base_url}/chat/completions")
    };
    let default_model = if provider == "openrouter" {
        "deepseek/deepseek-chat"
    } else {
        "deepseek-chat"
    };
    let model = if request.model.trim().is_empty() {
        default_model
    } else {
        request.model.trim()
    };

    let payload = json!({
        "model": model,
        "messages": request.messages,
        "temperature": request.temperature.unwrap_or(0.25),
        "max_tokens": request.max_tokens.unwrap_or(520),
        "stream": false,
    });

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(60))
        .build()
        .map_err(|e| format!("Could not build HTTP client: {e}"))?;

    let mut builder = client
        .post(&endpoint)
        .header("Content-Type", "application/json")
        .header("Authorization", format!("Bearer {api_key}"))
        .json(&payload);
    if provider == "openrouter" {
        builder = builder
            .header("HTTP-Referer", "https://github.com/quirps/LearningDigester")
            .header("X-Title", "Learning Digester");
    }

    let response = builder
        .send()
        .await
        .map_err(|e| format!("Network error reaching {provider}: {e}"))?;
    let status = response.status();
    let text = response
        .text()
        .await
        .map_err(|e| format!("Could not read provider response: {e}"))?;
    if !status.is_success() {
        let snippet: String = text.chars().take(400).collect();
        return Err(format!("Provider returned {}: {}", status.as_u16(), snippet));
    }
    let parsed: Value = serde_json::from_str(&text)
        .map_err(|e| format!("Provider returned invalid JSON: {e}"))?;
    let content = parsed["choices"][0]["message"]["content"]
        .as_str()
        .map(|s| s.trim().to_string())
        .unwrap_or_default();
    if content.is_empty() {
        return Err("Provider returned an empty response.".to_string());
    }
    Ok(content)
}

#[tauri::command]
fn open_external(url: String) -> Result<(), String> {
    if !url.starts_with("http://") && !url.starts_with("https://") {
        return Err("Only http(s) links are allowed.".to_string());
    }
    if url.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("Invalid URL.".to_string());
    }
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("rundll32.exe")
            .args(["url.dll,FileProtocolHandler", &url])
            .spawn()
            .map_err(|e| format!("Could not open link: {e}"))?;
        return Ok(());
    }
    #[cfg(not(target_os = "windows"))]
    {
        Err("Opening external links is only wired on Windows.".to_string())
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            chat_completion,
            provider_key_status,
            download_source,
            set_fullscreen,
            open_external
        ])
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while building tauri application");
}
