import { useEffect, useState } from "react";
import { KeyRound, X } from "lucide-react";
import { PROVIDER_DEFAULTS, type LlmSettings, type Provider, type ServerKeyStatus } from "../lib/llm";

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
            The bundled Attention digest, figures, animation, and recall checks work with no key. A key only powers the{" "}
            <strong>Explain more</strong> action. DeepSeek is the default; OpenRouter is the fallback for other models.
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
                ? `A server-side ${PROVIDER_DEFAULTS[provider].label} key is already configured in .env. Leave this blank to use it, or paste a key to override it locally.`
                : "Stored only in this app profile (localStorage) and sent through the local proxy or Tauri command; it is never bundled into the app or committed."}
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

          <div className="modal-note">
            <strong>Pipeline parity.</strong> <code>npm run digest -- &lt;paper.pdf&gt;</code> reads <code>DEEPSEEK_API_KEY</code> or{" "}
            <code>OPENROUTER_API_KEY</code> from the environment. The app never reads those env vars; it uses the key saved here.
            If the browser blocks a direct request (CORS), use the OpenRouter option or the CLI for the same explanation.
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
