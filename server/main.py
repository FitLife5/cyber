import os
import re
import time
import uuid
import json
from dotenv import load_dotenv
load_dotenv()
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from qdrant_client import QdrantClient
from qdrant_client.models import Distance, VectorParams, PointStruct
from sentence_transformers import SentenceTransformer
from groq import Groq

app = FastAPI(title="CyberShield AI API (Groq Powered)")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# 1. Локальний Qdrant та модель ембеддингів
qdrant = QdrantClient(path="./qdrant_storage")
embedder = SentenceTransformer("all-MiniLM-L6-v2")
COLLECTION_NAME = "soc_playbooks"

if not qdrant.collection_exists(COLLECTION_NAME):
    qdrant.create_collection(
        collection_name=COLLECTION_NAME,
        vectors_config=VectorParams(size=384, distance=Distance.COSINE),
    )
    initial_rules = [
        {
            "title": "Playbook #01: SSH Brute-Force Attack",
            "content": "При масових невдалих спробах входу по SSH (Failed password) негайно заблокувати IP-адресу джерела через sudo ufw deny from <IP>, вимкнути root-доступ у /etc/ssh/sshd_config та перевірити успішні сесії командою lastlog."
        },
        {
            "title": "Playbook #02: SQL Injection (SQLi) в HTTP-запитах",
            "content": "При виявленні символів ' OR 1=1, UNION SELECT або спроб обходу авторизації в URL/POST запитах заблокувати IP на рівні WAF/Nginx, перевірити логи БД та проаналізувати вразливий ендпоінт на наявність непараметризованих запитів."
        }
    ]
    for rule in initial_rules:
        vec = embedder.encode(f"{rule['title']}. {rule['content']}").tolist()
        qdrant.upsert(
            collection_name=COLLECTION_NAME,
            points=[PointStruct(id=str(uuid.uuid4()), vector=vec, payload=rule)]
        )

# 2. Маскування секретів (DLP Sanitizer)
def sanitize_log(raw_log: str) -> str:
    return re.sub(
        r'(password|passwd|pwd|token|secret|api_key|bearer)[=:\s]+[^\s"\']+',
        r'\1=[REDACTED_SECRET]',
        raw_log,
        flags=re.IGNORECASE,
    )

class PlaybookCreate(BaseModel):
    title: str
    content: str

class LogAnalyzeRequest(BaseModel):
    log_text: str

@app.get("/")
def health_check():
    return {"status": "online", "service": "CyberShield AI (Groq)"}

@app.get("/api/knowledge")
def get_playbooks():
    records, _ = qdrant.scroll(collection_name=COLLECTION_NAME, limit=50)
    return [{"id": r.id, "title": r.payload["title"], "content": r.payload["content"]} for r in records]

@app.post("/api/knowledge")
def add_playbook(item: PlaybookCreate):
    vector = embedder.encode(f"{item.title}. {item.content}").tolist()
    point_id = str(uuid.uuid4())
    qdrant.upsert(
        collection_name=COLLECTION_NAME,
        points=[
            PointStruct(
                id=point_id,
                vector=vector,
                payload={"title": item.title, "content": item.content}
            )
        ]
    )
    return {"status": "success", "id": point_id, "message": "Правило збережено в Qdrant"}

@app.post("/api/analyze")
def analyze_incident(req: LogAnalyzeRequest):
    if not req.log_text.strip():
        raise HTTPException(status_code=400, detail="Текст логу порожній")

    start_time = time.time()
    clean_log = sanitize_log(req.log_text)

    # Пошук регламенту в Qdrant
    query_vector = embedder.encode(clean_log).tolist()
    search_results = qdrant.query_points(
        collection_name=COLLECTION_NAME,
        query=query_vector,
        limit=1
    ).points

    matched_playbook = "Загальні рекомендації SOC"
    playbook_context = "Стандартний протокол реагування на інциденти."
    if search_results and search_results[0].score > 0.25:
        matched_playbook = f"{search_results[0].payload['title']} (збіг: {round(search_results[0].score * 100)}%)"
        playbook_context = search_results[0].payload["content"]

    # Виклик Groq API
    groq_api_key = os.getenv("GROQ_API_KEY")
    model_name = "openai/gpt-oss-120b"

    if groq_api_key:
        client = Groq(api_key=groq_api_key)
        system_prompt = (
            "Ти — експерт SOC із кібербезпеки. Проаналізуй лог і поверни відповідь СУВОРО у форматі JSON "
            "з такими полями: "
            '"threat_level" ("CRITICAL", "WARNING" або "SAFE"), '
            '"attack_type" (назва атаки українською), '
            '"summary" (пояснення інциденту 2-3 реченнями українською), '
            '"recommended_actions" (масив із 3-4 конкретних кроків/команд терміналу українською).'
        )
        user_prompt = f"Внутрішній регламент компанії:\n{playbook_context}\n\nОчищений лог для аналізу:\n{clean_log}"

        chat_completion = client.chat.completions.create(
            messages=[
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            model=model_name,
            temperature=0.2,
            response_format={"type": "json_object"},
        )
        ai_data = json.loads(chat_completion.choices[0].message.content)
    else:
        # Резервний аналіз, якщо ключ GROQ_API_KEY ще не задано
        model_name = "local-fallback (no GROQ_API_KEY)"
        is_ssh = "ssh" in clean_log.lower() or "failed password" in clean_log.lower()
        is_sqli = "select" in clean_log.lower() or "1=1" in clean_log.lower()
        ai_data = {
            "threat_level": "CRITICAL" if (is_ssh or is_sqli) else "WARNING",
            "attack_type": "SSH Brute-Force атака" if is_ssh else ("SQL-ін'єкція" if is_sqli else "Підозріла активність"),
            "summary": f"Виявлено аномалію в логах. Застосовано регламент: {playbook_context}",
            "recommended_actions": [
                "Заблокувати IP-адресу зловмисника у фаєрволі: sudo ufw deny from <IP>",
                "Перевірити журнали автентифікації та активні сесії",
                "Змінити скомпрометовані паролі та токени"
            ]
        }

    latency_ms = int((time.time() - start_time) * 1000)

    return {
        "threat_level": ai_data.get("threat_level", "WARNING"),
        "attack_type": ai_data.get("attack_type", "Невідома загроза"),
        "matched_playbook": matched_playbook,
        "sanitized_log": clean_log,
        "summary": ai_data.get("summary", ""),
        "recommended_actions": ai_data.get("recommended_actions", []),
        "metrics": {
            "latency_ms": latency_ms,
            "model": model_name,
        }
    }