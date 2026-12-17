import { useEffect, useState } from "react";
import { Download, KeyRound, X } from "lucide-react";
import { PROVIDER_DEFAULTS, type LlmSettings, type Provider, type ServerKeyStatus } from "../lib/llm";
import { activitySnapshot, exportActivityJson, logActivity } from "../lib/activity";

interface SettingsModalProps {
  settings: LlmSettings;
  serverStatus: ServerKeyStatus;
  onSave: (settings: LlmSettings) => void;
  onClose: () => void;
}

export function SettingsModal({ settings, serverStatus, onSave, onClose }: SettingsModalProps) {
  const [provider, setProvider] = useState<Provider>(settings.provider);
  const [apiKey, setApiKey] = useState(settings.apiKey);
  const [model, setModel] = useState(settings.model);
  const [baseUrl, setBaseUrl] = useState(settings.baseUrl);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const pickProvider = (next: Provider) => {
    if (next === provider) return;
    setProvider(next);
    setModel(PROVIDER_DEFAULTS[next].model);
    setBaseUrl(PROVIDER_DEFAULTS[next].baseUrl);
    setApiKey("");
  };

  const save = () => {
    onSave({
      provider,
      apiKey: apiKey.trim(),
      model: model.trim() || PROVIDER_DEFAULTS[provider].model,
      baseUrl: baseUrl.trim() || PROVIDER_DEFAULTS[provider].baseUrl,
    });
  };

  const activityCount = activitySnapshot().events.length;
  const exportLog = () => {
    const payload = exportActivityJson();
    const blob = new Blob([payload], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `learning-digester-activity-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    logActivity({
      kind: "ui",
      surface: "settings",
      action: "activity_export",
      data: { events: activityCount },
    });
  };

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="settings-title">
        <header className="modal-head">
          <div>
            <div className="eyebrow">Local settings</div>
            <h2 id="settings-title">Model connection</h2>
          </div>
          <button type="button" className="icon-btn" aria-label="Close settings" onClick={onClose}>
            <X size={18} />
          </button>
        </header>

        <div className="modal-body">
          <p className="modal-lede">
            Key stays local. DeepSeek is default; OpenRouter is fallback.
          </p>

          <div className="field">
            <span className="field-label">Provider</span>
            <div className="provider-grid" role="radiogroup" aria-label="Model provider">
              {(Object.keys(PROVIDER_DEFAULTS) as Provider[]).map((p) => (
                <button
                  key={p}
                  type="button"
                  role="radio"
                  aria-checked={provider === p}
                  className={`provider-card${provider === p ? " is-on" : ""}`}
                  onClick={() => pickProvider(p)}
                >
                  <strong>{PROVIDER_DEFAULTS[p].label}</strong>
                  <span>{p === "deepseek" ? "Default · direct DeepSeek API" : "Fallback · many models, one key"}</span>
                </button>
              ))}
            </div>
          </div>

          <label className="field">
            <span className="field-label">API key</span>
            <div className="input-with-icon">
              <KeyRound size={15} />
              <input
                type="password"
                autoComplete="off"
                spellCheck={false}
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                placeholder={provider === "deepseek" ? "sk-… (DeepSeek)" : "sk-or-v1-… (OpenRouter)"}
              />
            </div>
            <span className="field-hint">
              {serverStatus[provider]
                ? `${PROVIDER_DEFAULTS[provider].label} key configured in .env — leave blank to use it.`
                : "Stored locally; never bundled or committed."}
            </span>
          </label>

          <div className="field-row">
            <label className="field">
              <span className="field-label">Model</span>
              <input
                type="text"
                spellCheck={false}
                value={model}
                onChange={(event) => setModel(event.target.value)}
                placeholder={PROVIDER_DEFAULTS[provider].model}
              />
            </label>
            <label className="field">
              <span className="field-label">Base URL</span>
              <input
                type="text"
                spellCheck={false}
                value={baseUrl}
                onChange={(event) => setBaseUrl(event.target.value)}
                placeholder={PROVIDER_DEFAULTS[provider].baseUrl}
              />
            </label>
          </div>

          <div className="activity-export-row">
            <span>Local activity log · {activityCount} events</span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={exportLog}>
              <Download size={13} /> Export JSON
            </button>
          </div>

        </div>

        <footer className="modal-foot">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={save}>
            Save settings
          </button>
        </footer>
      </div>
    </div>
  );
}
