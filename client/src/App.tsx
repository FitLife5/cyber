import React, { useState, useEffect } from "react";
import "./App.css";

interface AnalysisResult {
  threat_level: "CRITICAL" | "WARNING" | "SAFE";
  attack_type: string;
  matched_playbook: string;
  sanitized_log: string;
  summary: string;
  recommended_actions: string[];
  metrics: {
    latency_ms: number;
    model: string;
  };
}

interface PlaybookItem {
  id: string;
  title: string;
  content: string;
}

const API_URL = "http://localhost:8000";

const PRESET_LOGS = {
  ssh: `Nov 29 14:22:01 prod-server sshd[9412]: Failed password for root from 185.220.101.4 port 51234 ssh2
Nov 29 14:22:03 prod-server sshd[9412]: Failed password for root from 185.220.101.4 port 51234 ssh2
Nov 29 14:22:05 prod-server sshd[9412]: Failed password for admin from 185.220.101.4 port 51238 ssh2`,
  sqli: `192.168.1.88 - - [29/Nov/2026:14:25:10 +0000] "GET /api/users?id=1' OR '1'='1' UNION SELECT username, password FROM users-- HTTP/1.1" 500 1024`,
  leak: `[2026-11-29 14:30:00] ERROR AuthService: Connection failed for user=admin password=SuperSecretPassword123! token=sk-live-987654321abcdef`,
};

export default function App() {
  const [activeTab, setActiveTab] = useState<"analyzer" | "knowledge">("analyzer");
  const [apiOnline, setApiOnline] = useState<boolean>(false);

  // Стан аналізатора
  const [logText, setLogText] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(false);
  const [result, setResult] = useState<AnalysisResult | null>(null);
  const [checkedSteps, setCheckedSteps] = useState<Record<number, boolean>>({});

  // Стан бази знань (Qdrant)
  const [playbooks, setPlaybooks] = useState<PlaybookItem[]>([]);
  const [newTitle, setNewTitle] = useState<string>("");
  const [newContent, setNewContent] = useState<string>("");
  const [savingRule, setSavingRule] = useState<boolean>(false);

  // Перевірка статусу бекенду та завантаження правил
  useEffect(() => {
    fetch(`${API_URL}/`)
      .then((res) => setApiOnline(res.ok))
      .catch(() => setApiOnline(false));

    loadPlaybooks();
  }, []);

  const loadPlaybooks = async () => {
    try {
      const res = await fetch(`${API_URL}/api/knowledge`);
      if (res.ok) {
        const data = await res.json();
        setPlaybooks(data);
      }
    } catch (e) {
      console.error("Помилка завантаження Playbooks:", e);
    }
  };

  const handleAnalyze = async () => {
    if (!logText.trim()) return;
    setLoading(true);
    setResult(null);
    setCheckedSteps({});

    try {
      const res = await fetch(`${API_URL}/api/analyze`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ log_text: logText }),
      });
      const data = await res.json();
      setResult(data);
    } catch (error) {
      alert("Помилка з'єднання з сервером FastAPI (перевір, чи запущено порт 8000)");
    } finally {
      setLoading(false);
    }
  };

  const handleAddPlaybook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim() || !newContent.trim()) return;
    setSavingRule(true);

    try {
      const res = await fetch(`${API_URL}/api/knowledge`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: newTitle, content: newContent }),
      });
      if (res.ok) {
        setNewTitle("");
        setNewContent("");
        await loadPlaybooks();
        alert("Інструкцію векторизовано та збережено в Qdrant!");
      }
    } catch (error) {
      alert("Не вдалося зберегти правило");
    } finally {
      setSavingRule(false);
    }
  };

  const copyCommand = (text: string) => {
    navigator.clipboard.writeText(text);
  };

  return (
    <div className="soc-container">
      {/* Шапка */}
      <header className="soc-header">
        <div className="logo-block">
          <span className="shield-icon">🛡️</span>
          <h1>CyberShield AI</h1>
          <span className="subtitle">SOC Incident Response Assistant</span>
        </div>

        <nav className="soc-nav">
          <button
            className={activeTab === "analyzer" ? "nav-btn active" : "nav-btn"}
            onClick={() => setActiveTab("analyzer")}
          >
            🔍 Аналізатор логів
          </button>
          <button
            className={activeTab === "knowledge" ? "nav-btn active" : "nav-btn"}
            onClick={() => setActiveTab("knowledge")}
          >
            📚 База знань (Qdrant RAG)
          </button>
        </nav>

        <div className={`status-badge ${apiOnline ? "online" : "offline"}`}>
          <span className="dot"></span>
          {apiOnline ? "API & Qdrant Online" : "Backend Offline"}
        </div>
      </header>

      {/* ВКЛАДКА 1: АНАЛІЗАТОР */}
      {activeTab === "analyzer" && (
        <main className="analyzer-grid">
          <section className="panel input-panel">
            <div className="panel-header">
              <h2>Сирі журнали подій (Logs)</h2>
              <div className="presets">
                <span>Тестові атаки:</span>
                <button onClick={() => setLogText(PRESET_LOGS.ssh)}>SSH Brute-Force</button>
                <button onClick={() => setLogText(PRESET_LOGS.sqli)}>SQL-ін'єкція</button>
                <button onClick={() => setLogText(PRESET_LOGS.leak)}>Витік пароля</button>
              </div>
            </div>

            <textarea
              className="log-textarea"
              rows={9}
              placeholder="Вставте сюди технічний лог сервера, фаєрволу або веб-додатку..."
              value={logText}
              onChange={(e) => setLogText(e.target.value)}
            />

            <button
              className="primary-btn"
              onClick={handleAnalyze}
              disabled={loading || !logText.trim()}
            >
              {loading ? "⏳ Аналіз через Qdrant та LLM..." : "⚡ Проаналізувати загрозу"}
            </button>
          </section>

          {/* Результат аналізу */}
          <section className="panel result-panel">
            <h2>Вердикт AI-асистента</h2>

            {!result && !loading && (
              <div className="empty-state">
                Вставте лог зліва або оберіть тестову атаку, щоб отримати план реагування.
              </div>
            )}

            {loading && <div className="loading-state">Виконується очищення секретів та векторний пошук...</div>}

            {result && (
              <div className="result-content">
                <div className="verdict-top">
                  <span className={`threat-badge ${result.threat_level.toLowerCase()}`}>
                    {result.threat_level}
                  </span>
                  <h3>{result.attack_type}</h3>
                </div>

                <div className="rag-source">
                  <strong>📌 Знайдено в Qdrant:</strong> {result.matched_playbook}
                </div>

                <p className="summary-text">{result.summary}</p>

                <div className="sanitized-box">
                  <small>🔒 Очищений лог (переданий в LLM без секретів):</small>
                  <pre>{result.sanitized_log}</pre>
                </div>

                <div className="actions-list">
                  <h4>План реагування (Playbook):</h4>
                  {result.recommended_actions.map((action, idx) => (
                    <div key={idx} className="action-item">
                      <label>
                        <input
                          type="checkbox"
                          checked={!!checkedSteps[idx]}
                          onChange={() =>
                            setCheckedSteps((prev) => ({ ...prev, [idx]: !prev[idx] }))
                          }
                        />
                        <span className={checkedSteps[idx] ? "done" : ""}>{action}</span>
                      </label>
                      <button className="copy-btn" onClick={() => copyCommand(action)}>
                        Копіювати
                      </button>
                    </div>
                  ))}
                </div>

                <div className="metrics-footer">
                  Модель: <code>{result.metrics.model}</code> | Час відповіді:{" "}
                  <code>{result.metrics.latency_ms} мс</code>
                </div>
              </div>
            )}
          </section>
        </main>
      )}

      {/* ВКЛАДКА 2: БАЗА ЗНАНЬ QDRANT */}
      {activeTab === "knowledge" && (
        <main className="knowledge-grid">
          <section className="panel">
            <h2>Додати регламент у Qdrant</h2>
            <form onSubmit={handleAddPlaybook} className="playbook-form">
              <label>Назва інструкції / типу атаки:</label>
              <input
                type="text"
                placeholder="Наприклад: Playbook #03: Блокування DDoS-атак"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                required
              />

              <label>Покрокова інструкція реагування:</label>
              <textarea
                rows={6}
                placeholder="Опишіть, які команди виконати та які порти закрити..."
                value={newContent}
                onChange={(e) => setNewContent(e.target.value)}
                required
              />

              <button type="submit" className="primary-btn" disabled={savingRule}>
                {savingRule ? "Векторизація..." : "💾 Зберегти у векторну БД"}
              </button>
            </form>
          </section>

          <section className="panel">
            <h2>Активні інструкції в Qdrant ({playbooks.length})</h2>
            <div className="playbooks-list">
              {playbooks.map((pb) => (
                <div key={pb.id} className="playbook-card">
                  <h4>{pb.title}</h4>
                  <p>{pb.content}</p>
                </div>
              ))}
            </div>
          </section>
        </main>
      )}
    </div>
  );
}