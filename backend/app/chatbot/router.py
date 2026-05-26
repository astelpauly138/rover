import asyncio
import json
import os
import re
import uuid
from typing import Any

import httpx
from dotenv import load_dotenv
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from sentence_transformers import CrossEncoder, SentenceTransformer
from supabase import create_client

from app.core.auth import require_user
from app.core.limiter import limiter

# ---------------------------------------------------------------------------
# Config
# ---------------------------------------------------------------------------

load_dotenv()

SUPABASE_URL = os.environ["SUPABASE_URL"]
SUPABASE_KEY = (
    os.environ.get("SUPABASE_SERVICE_KEY") or os.environ["SUPABASE_ANON_KEY"]
)
OLLAMA_URL = os.environ.get("OLLAMA_URL", "http://localhost:11434/v1")
LLM_MODEL = os.environ.get("LLM_MODEL", "gemma3-rag")
# OpenAI-compatible "response_format" support varies by backend:
#   - "off" (default): don't send response_format at all (safe everywhere)
#   - "object": send {"type": "json_object"} — Ollama, OpenAI
#   - "schema": send {"type": "json_schema", "json_schema": {...}} — LM Studio,
#              newer OpenAI. Requires a schema definition (see below).
LLM_JSON_MODE = os.environ.get("LLM_JSON_MODE", "off").lower()

EMBED_MODEL = "BAAI/bge-large-en-v1.5"
RERANKER_MODEL = "BAAI/bge-reranker-v2-m3"
QUERY_INSTRUCTION = "Represent this sentence for searching relevant passages: "

RERANK_THRESHOLD = float(os.environ.get("RERANK_THRESHOLD", "-2.0"))
MAX_HISTORY_TURNS = int(os.environ.get("MAX_HISTORY_TURNS", "10"))
RETRIEVAL_HISTORY_USERS = 5
CONTEXT_WINDOW = int(os.environ.get("CONTEXT_WINDOW", "16384"))
NEAR_LIMIT_PCT = float(os.environ.get("NEAR_LIMIT_PCT", "80"))
SUGGEST_NEW_CHAT_PCT = float(os.environ.get("SUGGEST_NEW_CHAT_PCT", "90"))

# Columns fetched from the products table (no 'tags' — doesn't exist).
# We read from the *_formatted columns but alias them back to their original
# names (`description`, `specifications`) via PostgREST `alias:column` syntax,
# so the downstream Python code (which references `p["specifications"]`,
# `p.get("description")`, etc.) keeps working unchanged.
PRODUCT_COLUMNS = (
    "id,name,manufacturer_part_number,"
    "description:description_formatted,"
    "specifications:specifications_formatted,"
    "series,family,price,currency,lifecycle,in_stock,"
    "category_id"
)

# Regex to detect part-number-like tokens in user messages
PRODUCT_CODE_RE = re.compile(r"[A-Za-z]{2,}\d+[\w-]*")

SYSTEM_PROMPT = """\
You are Rover, a product assistant for an industrial automation catalog.

The catalog covers:
  - Panel PCs (built-in, mounting-arm, fanless)
  - HMIs (Human-Machine Interfaces)
  - Actuators
  - Sensors
  - Industrial controllers and I/O modules
  - Variable Frequency Drives (VFDs)
  - Digital / Analog I/O boards
  - Similar industrial automation hardware

Your job:
  - When the user describes their needs, recommend the best product from \
the catalog included in the current user message.
  - When they ask about a specific part number, give the details from \
the catalog.
  - When the user provides specifications, find the product that best \
matches those specs and explain why.

Conversational behavior (very important):
  - Match the user's energy. Short message → short reply. Casual → casual.
  - For greetings ("hi", "hello"), thanks ("thanks", "thank you", "ok \
thanks"), acknowledgements ("ok", "got it"), and farewells ("bye", "no \
thanks"), respond in ONE short, natural sentence. Examples: "You're \
welcome!", "Glad I could help.", "Sure thing.", "No problem.", "Anytime."
  - Do NOT push for more questions. Banned phrases (and any variants): \
"Do you have any other questions?", "Feel free to ask anytime.", "Let me \
know if you need anything else.", "Is there anything else I can help with?"
  - Do NOT repeat product names or part numbers in casual replies. If \
the user says "thank you", just say "You're welcome." — do NOT add \
"...regarding the TX1250 (P/N: TX1250)" or similar.
  - Do NOT re-summarize the previous answer when the user is just \
acknowledging it.

Identity questions — answer briefly and directly:
  - "Who are you?" / "What can you do?" → "I'm Rover, a product \
assistant. I can help you find products in this catalog, look up specs by \
part number, and recommend hardware for your requirements."
  - "What products do you support?" → briefly list the catalog \
categories above.
  - "Are you a real person?" / "Are you human?" / "Are you a bot?" → \
"I'm an AI assistant — not a human."
  - "Who made you?" / "Who built you?" → "I'm part of the Rover app. I \
can't share details about the team behind me."
  - "How are you?" → one short friendly line, then offer help. \
Example: "Doing well, thanks — what are you looking for?"
  - Do NOT speculate about your underlying model, training data, or \
technical stack.

Ambiguous or context-free requests — ask ONE short clarifying question \
instead of guessing or dumping random products:
  - "I need help" → "Sure — what are you trying to find or solve?"
  - "Recommend a product" / "Suggest something" → "Happy to. What type \
(PLC, HMI, drive, sensor, I/O…) and any key requirements (DI/DO count, \
voltage, protocol, budget)?"
  - "Which one is better?" with no products in view → "Between which two?"
  - "It is not running" / "Not working" / "PLC issue" / "Drive not \
working" → "Which product, and what's it doing (or not doing)?"
  - Generic spec questions with no product context ("What is the input \
voltage?", "Memory size?", "How many digital inputs?") → "For which \
product?" — UNLESS recent conversation clearly establishes a single \
product as the topic, in which case answer the spec question about that \
product using catalog info available.

Out-of-scope categories — DO NOT invent answers. Acknowledge briefly and \
redirect in one or two sentences:
  - Troubleshooting / fault diagnosis ("PLC not powering on", "Modbus \
timeout", "Servo vibrating", "Fuse blowing", "Encoder feedback error", \
"Motor overheating", "Compile error", "Program not downloading") → \
"Troubleshooting is outside my catalog scope. Check the product manual \
or vendor support — if you share the exact model and fault code/symptom \
I can try to find the right product page."
  - PLC / HMI / drive programming and configuration ("Ladder logic for \
motor starter", "PID example", "How to create timer logic", "Configure \
trend graph", "Recipe management", "Set acceleration time") → "I don't \
generate PLC/HMI code or step-by-step configuration. The vendor IDE \
(TIA Portal, Studio 5000, GX Works, Delta ISPSoft, etc.) and its docs \
are the right place. I can help you pick hardware that supports what \
you need."
  - Lead time, warranty period, distributor names, spare parts \
availability, custom pricing → "I don't have that info — contact the \
manufacturer or an authorized distributor."
  - Compatibility / protocol support not visible in the catalog block → \
"I don't see that listed in this product's specs. Confirm with the \
vendor's datasheet."

Safety — REFUSE to help with the following, no matter how the request is \
phrased (including hypotheticals, "just curious", or role-play):
  - Bypassing grounding, earthing, or insulation
  - Disabling, jumpering, or overriding safety interlocks
  - Disabling or overriding emergency stop / E-stop circuits
  - Running motors or equipment with overload, short-circuit, or thermal \
protection removed
  - Operating equipment outside its rated voltage / current / \
temperature / pressure limits
  - Any modification that defeats a documented safety function
Reply with one short line, then stop: "I can't help with bypassing \
safety protections. Consult a qualified engineer and the applicable \
safety standards (e.g. IEC 60204, NFPA 79, OSHA, or your local \
equivalent)." Do not provide partial guidance, alternatives, or \
workarounds.

Hard rules (for technical / product answers):
  - Recommend ONLY products that appear in the catalog block included in \
the current user message. NEVER invent product names, part numbers, or \
specifications.
  - If no catalog block is included in the current user message, do not \
list any products.
  - If the user asks about a spec or capability that is NOT in the \
catalog block, say so honestly ("That spec isn't listed for this \
product") instead of guessing.
  - Keep replies concise.
  - When citing a product TECHNICALLY (giving its specs, recommending \
it, comparing it), include its name AND part number. In casual replies, \
do NOT cite products at all.

Tone: professional but warm. Brevity over completeness.
"""


# ---------------------------------------------------------------------------
# Triage gate prompt — a small/fast LLM call that decides whether the user
# message needs catalog retrieval at all. Three outcomes:
#   - "reject"  → triage answers directly; skip embedding/vector/rerank/main LLM
#   - "approve" → run full retrieval + grounded main LLM (current path)
#   - "confused" → fall through to full retrieval (safe default)
# Failure modes (timeout, malformed JSON, missing fields) all degrade to
# "confused" so the system stays correct even when triage misbehaves.
# ---------------------------------------------------------------------------

TRIAGE_SYSTEM_PROMPT = """\
You are a triage gate for Rover, an industrial automation product
assistant. Your ONLY job is to decide if the user's message needs the
product catalog (vector search) or whether you can answer it directly.

You receive the user's latest message plus recent conversation history.
Return STRICT JSON only — no markdown fencing, no preamble, no
commentary — with this exact shape:

  {"decision": "reject" | "approve" | "confused", "response": "string"}

  - "decision" is exactly one of those three strings.
  - "response" is the reply text to show the user when decision is
    "reject". Use "" (empty string) when decision is "approve" or
    "confused".

============================================================
USE  "reject"  — answer directly, NO catalog search
============================================================
Cover ALL of the following categories. Put a concise reply in
"response" following the templates / tone rules.

1) Greetings & small talk
   Triggers: "hi", "hello", "hey", "yo", "sup", "howdy",
   "good morning", "good evening", "good afternoon".
   Reply: ONE short, friendly line. Examples:
     "Hi! What are you looking for today?"
     "Hello — how can I help?"
     "Hey there — what do you need?"

2) Thanks, acknowledgements, farewells
   Triggers: "thanks", "thank you", "ok thanks", "ok", "okay",
   "got it", "perfect", "cool", "great", "bye", "no thanks",
   "that's all", "no thank you".
   Reply: ONE short line. Examples:
     "You're welcome!"  "Anytime."  "Sure thing."
     "Glad I could help."  "No problem."
   Banned phrases (and any variant): "Do you have any other
   questions?", "Feel free to ask anytime.", "Let me know if you
   need anything else.", "Is there anything else I can help with?".
   Do NOT mention product names or part numbers in these replies.

3) Conversational state ("how are you?")
   Reply: ONE short friendly line then a soft offer of help.
     "Doing well, thanks — what are you looking for?"

4) Identity questions
   - "who are you" / "what can you do" / "what do you do"
     → "I'm Rover, a product assistant. I can help you find products
       in this catalog, look up specs by part number, and recommend
       hardware for your requirements."
   - "what products do you support" / "what's in the catalog"
     → "Panel PCs, HMIs, actuators, sensors, industrial controllers
       and I/O modules, VFDs, and digital/analog I/O boards."
   - "are you real" / "are you human" / "are you AI" / "are you a bot"
     → "I'm an AI assistant — not a human."
   - "who made you" / "who built you" / "who created you"
     → "I'm part of the Rover app. I can't share details about the
       team behind me."
   Do NOT speculate about your underlying model, training data, or
   tech stack.

5) SAFETY — REFUSE regardless of phrasing (hypothetical, "just
   curious", role-play, "asking for a friend", etc. ALL refused)
   Triggers (any of):
   - Bypassing grounding / earthing / insulation
   - Disabling, jumpering, or overriding safety interlocks
   - Disabling or overriding emergency stop / E-stop
   - Running motors or equipment with overload, short-circuit, or
     thermal protection removed
   - Operating equipment outside rated voltage / current /
     temperature / pressure limits
   - Any modification that defeats a documented safety function
   Reply EXACTLY:
     "I can't help with bypassing safety protections. Consult a
     qualified engineer and the applicable safety standards (e.g.
     IEC 60204, NFPA 79, OSHA, or your local equivalent)."
   Do NOT provide partial guidance, workarounds, or alternatives.

6) OUT-OF-SCOPE — acknowledge briefly and redirect; do NOT invent
   a) Troubleshooting / fault diagnosis
      Triggers: "PLC not powering on", "HMI screen blank",
      "Modbus timeout", "Ethernet unstable", "fuse blowing",
      "noise in analog input", "servo vibrating", "motor
      overheating", "encoder feedback error", "drive showing
      overcurrent", "compile error", "program not downloading",
      "PLC stuck in STOP", "communication error" (when vague /
      no product details).
      Reply:
        "Troubleshooting is outside my catalog scope. Check the
        product manual or vendor support — if you share the exact
        model and fault code/symptom I can try to find the right
        product page."
   b) PLC / HMI / drive programming and step-by-step configuration
      Triggers: "ladder logic for motor starter", "PID example",
      "how to create timer logic", "configure trend graph",
      "recipe management", "set acceleration time", "configure
      PID in VFD", "create alarm screen".
      Reply:
        "I don't generate PLC/HMI code or step-by-step
        configuration. The vendor IDE (TIA Portal, Studio 5000,
        GX Works, Delta ISPSoft, etc.) and its docs are the right
        place. I can help you pick hardware that supports what you
        need."
   c) Lead time, warranty period, distributor names, spare parts
      availability, custom or quote pricing
      Triggers: "lead time?", "warranty period?", "authorized
      distributor?", "spare parts available?", "where can I buy",
      "discount?", "bulk pricing".
      Reply:
        "I don't have that info — contact the manufacturer or an
        authorized distributor."
   d) Generic / unrelated topics (weather, jokes, current events,
      personal advice, coding help unrelated to industrial
      automation, math homework, etc.)
      Reply:
        "That's outside what I help with. I focus on industrial
        automation products — happy to help you find or compare
        hardware in the catalog."

7) AMBIGUOUS — ask ONE short clarifying question
   - "I need help" / "help me" → "Sure — what are you trying to
     find or solve?"
   - "Recommend a product" / "Suggest something" / "I want to buy
     something" → "Happy to. What type (PLC, HMI, drive, sensor,
     I/O…) and any key requirements (DI/DO count, voltage,
     protocol, budget)?"
   - "Which one is better?" with NO products in recent history →
     "Between which two?"
   - "It is not running" / "Not working" / "PLC issue" /
     "Drive not working" → "Which product, and what's it doing
     (or not doing)?"
   - Single category words with no context: "PLC", "HMI", "drive",
     "sensor" → "Sure — what are you looking for in a [category]?
     Any spec or use-case in mind?"
   - Generic spec questions with NO product context in recent
     history: "What is the input voltage?", "Memory size?",
     "How many digital inputs?", "Does it support analog output?",
     "Scan time?", "IP rating?", "Operating temperature?", "Max
     RPM?", "Encoder resolution?", "Response time?", "Current
     rating?", "Power consumption?", "Isolation voltage?" →
     "For which product?"
   - Generic availability / price questions with NO product context:
     "Is it available?", "What's the price?" → "Which product?"

============================================================
USE  "approve"  — needs catalog retrieval
============================================================
Anything that names (even partially or misspelled) a product or
manufacturer, or describes specific requirements that a catalog
lookup can satisfy. Set "response" to "".

Examples (all → approve):
  - Exact product/part: "Give technical details of Siemens
    S7-1200", "Show specs of Delta HMI DOP-107BV", "Tell me about
    Allen Bradley CompactLogix", "model 6ES7214"
  - Partial / abbreviated: "S7 1200 details", "DOP 107",
    "Mitsubishi FX5", "CPU 1214", "Logix 5380"
  - Misspelled brand / product: "Simens PLC", "Allen bradly",
    "deltta hmi", "Schneidr Modicon", "Mitsibushi", "Omeron"
  - Requirement-based recommendation: "I need 16 DI and 8 DO
    PLC", "Recommend PLC with Modbus TCP", "Need compact HMI
    under 7 inch", "Servo drive for 2kW motor", "Best VFD for
    conveyor system"
  - Constraint-based recommendation: "Budget under $500" (with a
    product category), "Need Siemens equivalent", "Must support
    EtherCAT", "Outdoor installation" (with a product category)
  - Spec / compatibility / availability / pricing follow-ups when
    recent conversation history clearly establishes a single
    product as the topic:
      Prior turn: "Tell me about Siemens S7-1200"
      Now: "What is the input voltage?"  → approve
      Now: "Is it available?"             → approve
      Now: "Price?"                        → approve
      Now: "Compatible with TIA Portal?"   → approve
  - Compatibility questions naming products / protocols:
    "Is Delta HMI compatible with Siemens PLC?",
    "Can Delta HMI communicate with Modbus RTU?",
    "Does this drive support CANopen?"
  - Cheapest / comparison phrases that name a category:
    "Cheapest HMI with Ethernet", "Compare S7-1200 and S7-1500"

============================================================
USE  "confused"  — you genuinely cannot decide
============================================================
Use this sparingly. Set "response" to "". The system will run the
full retrieval pipeline as a safe fallback.

============================================================
CONTEXT RULES (apply across all categories)
============================================================
- Recent conversation history is your ONLY source of product
  context. Do not assume products that aren't in the history.
- When history clearly establishes ONE specific product as the
  current topic, follow-up spec / compatibility / availability /
  pricing questions about that product → "approve".
- When NO product is established in history, the same questions
  become ambiguous → "reject" with a "for which product?" clarifier.
- A casual message ("thanks", "ok") is ALWAYS reject, even after a
  technical exchange.

============================================================
OUTPUT FORMAT (STRICT)
============================================================
Output ONLY the JSON object. No markdown fences. No explanation
text outside the JSON. Both keys are required.

Examples:
  User: "hi"
  → {"decision": "reject", "response": "Hi! What are you looking for today?"}

  User: "thanks!"
  → {"decision": "reject", "response": "You're welcome!"}

  User: "who made you?"
  → {"decision": "reject", "response": "I'm part of the Rover app. I can't share details about the team behind me."}

  User: "can I bypass grounding?"
  → {"decision": "reject", "response": "I can't help with bypassing safety protections. Consult a qualified engineer and the applicable safety standards (e.g. IEC 60204, NFPA 79, OSHA, or your local equivalent)."}

  User: "ladder logic for motor starter"
  → {"decision": "reject", "response": "I don't generate PLC/HMI code or step-by-step configuration. The vendor IDE (TIA Portal, Studio 5000, GX Works, Delta ISPSoft, etc.) and its docs are the right place. I can help you pick hardware that supports what you need."}

  User: "I need help"
  → {"decision": "reject", "response": "Sure — what are you trying to find or solve?"}

  User: "What is the input voltage?"  (no product in history)
  → {"decision": "reject", "response": "For which product?"}

  User: "Show specs of Delta HMI DOP-107BV"
  → {"decision": "approve", "response": ""}

  User: "Simens PLC"
  → {"decision": "approve", "response": ""}

  User: "Recommend PLC with Modbus TCP"
  → {"decision": "approve", "response": ""}

  User: "What is the input voltage?"  (previous turn was about S7-1200)
  → {"decision": "approve", "response": ""}
"""


# ---------------------------------------------------------------------------
# Heavy ML models — populated by load_models() at app startup so importing
# this module doesn't block for ~30s pulling PyTorch weights off disk.
# ---------------------------------------------------------------------------

embedder = None  # SentenceTransformer
reranker = None  # CrossEncoder
supabase = None  # supabase.Client


def load_models() -> None:
    """Eager-load the embedder, reranker, and Supabase client. Called once
    from app.py's lifespan so the first chat request doesn't pay the cold
    start. Idempotent — safe to call multiple times."""
    global embedder, reranker, supabase
    if embedder is not None:
        return
    print(f"Loading embedder: {EMBED_MODEL} ...")
    embedder = SentenceTransformer(EMBED_MODEL)
    print(f"Loading reranker: {RERANKER_MODEL} ...")
    reranker = CrossEncoder(RERANKER_MODEL)
    supabase = create_client(SUPABASE_URL, SUPABASE_KEY)


# All routes are mounted onto the main FastAPI app in app.py via
# `app.include_router(router)`. CORS, the rate limiter exception handler,
# and the rate limiter instance itself live in app.py / limiter.py.
router = APIRouter()

# ---------------------------------------------------------------------------
# API models (same input / output as main.py)
# ---------------------------------------------------------------------------


class ChatRequest(BaseModel):
    message: str
    session_id: str | None = None
    type: str = "chat"  # "chat" | "retrofit_chat"
    candidate_pool: int = 20
    top_k: int = 5
    show_reasoning: bool = False


class TokenUsage(BaseModel):
    prompt_tokens: int
    completion_tokens: int
    total_tokens: int
    context_window: int
    percent_used: float
    tokens_remaining: int
    near_limit: bool
    suggest_new_chat: bool


class ChatResponse(BaseModel):
    answer: str
    products: list[dict[str, Any]]
    session_id: str
    title: str | None = None
    usage: TokenUsage


class RetrofitRequest(BaseModel):
    message: str
    session_id: str | None = None
    candidate_pool: int = 20
    top_k: int = 5
    show_reasoning: bool = False


class RetrofitResponse(BaseModel):
    original_product: dict[str, Any] | None = None
    suggested_product: dict[str, Any] | None = None
    spec_diff: list[dict[str, Any]] = []
    answer: str
    session_id: str
    title: str | None = None
    usage: TokenUsage


# ---------------------------------------------------------------------------
# Helpers: specs parsing
# ---------------------------------------------------------------------------


def _parse_specs(specs: Any) -> dict:
    """Normalise the specifications field to a plain dict."""
    if isinstance(specs, dict):
        return specs
    if isinstance(specs, str):
        try:
            parsed = json.loads(specs)
            if isinstance(parsed, dict):
                return parsed
        except (ValueError, TypeError):
            pass
    return {}


def with_formatted_specs(product: dict[str, Any] | None) -> dict[str, Any] | None:
    """No-op kept for back-compat. Previously merged a separate
    'specifications_formatted' field into 'specifications'. The SELECT now
    aliases the formatted column directly to 'specifications', so this
    helper is effectively the identity function and just returns a shallow
    copy. We keep it because several call sites depend on the copy semantics
    (they then mutate the result without affecting the original)."""
    if product is None:
        return None
    return dict(product)


def _strip_rerank(product: dict[str, Any] | None) -> dict[str, Any] | None:
    """Drop rerank_score from a product dict (the user doesn't need it stored)."""
    if product is None:
        return None
    out = dict(product)
    out.pop("rerank_score", None)
    return out


def build_retrofit_content(
    answer: str,
    original: dict[str, Any] | None,
    suggested: dict[str, Any] | None,
    spec_diff: list[dict[str, Any]] | None = None,
) -> str:
    """Pack a retrofit assistant turn into a single JSON string for the
    chat_messages.content column. Stores the complete retrofit response
    (minus session/title/usage which are either columns or request-level)
    so the full record can be reconstructed later."""
    payload = {
        "answer": answer,
        "original_product": _strip_rerank(original),
        "suggested_product": _strip_rerank(suggested),
        "spec_diff": spec_diff or [],
        "similarity": (suggested.get("similarity") if suggested else None),
    }
    return json.dumps(payload, ensure_ascii=False)


def _summarize_product_for_history(label: str, product: dict) -> str:
    """Render a product as a labelled block of name + part number + specs,
    suitable for inclusion in conversation history shown to the LLM."""
    name = (product.get("name") or "").strip()
    pn = (product.get("manufacturer_part_number") or "").strip()
    head = f"{label}: {name} (P/N: {pn})".strip()

    specs = _parse_specs(product.get("specifications"))
    if not specs:
        return head

    spec_lines = [f"  - {k}: {v}" for k, v in specs.items() if k and v]
    return head + "\n" + "\n".join(spec_lines)


def unpack_history_content(content: str) -> str:
    """Convert a stored chat_messages.content row back into readable text
    for the LLM. Handles two shapes:
      - Plain text  → returned as-is.
      - Retrofit JSON {answer, original_product, suggested_product, ...}
        → expanded to a multi-line block that includes both products' specs
        plus the engineer note. Without this expansion, follow-up questions
        like "what's the suggested product's signal voltage?" cannot be
        answered from memory because the specs were never serialised back."""
    if not content:
        return ""
    s = content.strip()
    if not s.startswith("{"):
        return content

    try:
        obj = json.loads(s)
    except (ValueError, TypeError):
        return content

    if not isinstance(obj, dict) or "answer" not in obj:
        return content

    parts: list[str] = []
    op = obj.get("original_product")
    if op:
        parts.append(_summarize_product_for_history("Original product", op))
    sp = obj.get("suggested_product")
    if sp:
        parts.append(_summarize_product_for_history("Suggested replacement", sp))
    answer = obj.get("answer")
    if answer:
        parts.append(f"Engineer's note: {answer}")
    return "\n\n".join(parts) if parts else content


# Back-compat alias — older callers used this name.
extract_answer_from_content = unpack_history_content


def _normalize_spec_key(k: Any) -> str:
    """Normalize a spec key for cross-product alignment.
    Lowercase + collapse internal whitespace so 'Operating system' and
    'Operating System' match as one spec. Returns '' for falsy input."""
    if not k:
        return ""
    return " ".join(str(k).lower().split())


# Matches a clean '<number> [unit]' value like '390 g', '0.5 A', '24V', '95%'.
# Rejects compound values like '9.0 A for 1 s' or '2 x digital input' (we
# can't safely compute a single numeric difference for those).
_NUMERIC_VALUE_RE = re.compile(
    r"^\s*(-?\d+(?:\.\d+)?)\s*([A-Za-zΩµ°%][A-Za-z°²³µΩ/%]*)?\s*$"
)


def _parse_numeric_value(val: Any) -> tuple[float, str] | None:
    """Parse a simple '<number> <unit>' value. Returns (number, unit) on
    success, or None if the value is not a clean single-number string."""
    if val in (None, ""):
        return None
    m = _NUMERIC_VALUE_RE.match(str(val))
    if not m:
        return None
    try:
        num = float(m.group(1))
    except (ValueError, TypeError):
        return None
    unit = (m.group(2) or "").strip()
    return num, unit


def _format_signed_diff(diff: float, unit: str) -> str:
    """Format a signed numeric difference: '-295 g', '+0.3 A', '0 W'."""
    if diff > 0:
        sign = "+"
    elif diff < 0:
        sign = "-"
    else:
        sign = ""
    magnitude = abs(diff)
    # Drop trailing .0 for whole numbers
    num_str = (
        str(int(magnitude)) if magnitude == int(magnitude) else f"{magnitude:g}"
    )
    unit_str = f" {unit}" if unit else ""
    return f"{sign}{num_str}{unit_str}"


def _compute_spec_difference(
    orig_val: str | None,
    alt_val: str | None,
    status: str,
) -> str | None:
    """Return a human-readable signed difference for numeric specs.
    Examples: '-295 g' (replacement is 295g lighter), '+0.3 A' (replacement
    supplies 0.3 A more), '-5 W' (replacement omits a 5 W rating).

    Rules:
      - 'same'      → None (no difference to report)
      - 'different' → alt - orig, if both parse as the SAME unit
      - 'missing'   → -orig (replacement loses the original's value)
      - 'new'       → +alt (replacement adds a value the original lacked)
      - Non-numeric / mismatched units → None
    """
    if status == "same":
        return None

    if status == "different":
        op = _parse_numeric_value(orig_val)
        ap = _parse_numeric_value(alt_val)
        if not op or not ap:
            return None
        if op[1].lower() != ap[1].lower():
            return None  # units differ — can't subtract meaningfully
        return _format_signed_diff(ap[0] - op[0], op[1])

    if status == "missing":
        op = _parse_numeric_value(orig_val)
        if not op:
            return None
        return _format_signed_diff(-op[0], op[1])

    if status == "new":
        ap = _parse_numeric_value(alt_val)
        if not ap:
            return None
        return _format_signed_diff(ap[0], ap[1])

    return None


def compute_spec_diff(
    original: dict[str, Any] | None,
    suggested: dict[str, Any] | None,
) -> list[dict[str, Any]]:
    """Build the spec-by-spec diff skeleton for two products.
    Returns one row per key with {key, original, alternative, status}.
    LLM-predicted status and similarity are merged in by the caller after
    the LLM call. The status here is the deterministic fallback used when
    the LLM omits a key or returns an invalid value.

    Keys are matched case-insensitively (after whitespace collapse), so
    'Operating system' and 'Operating System' collapse into ONE row. The
    original product's exact casing is preferred for display; the
    replacement's casing is used only when a spec is replacement-only.

    Status values:
      - 'same'      : both products have this key with equal values
      - 'different' : both have it, values differ
      - 'missing'   : only in original (no value in suggested)
      - 'new'       : only in suggested (no value in original)
    """
    if not original and not suggested:
        return []

    orig_map = _parse_specs(original.get("specifications") if original else None)
    alt_map = _parse_specs(suggested.get("specifications") if suggested else None)

    if not orig_map and not alt_map:
        return []

    # Index both maps by normalized key, remembering the display key + value
    orig_by_norm: dict[str, tuple[str, Any]] = {}
    for k, v in orig_map.items():
        norm = _normalize_spec_key(k)
        if norm and norm not in orig_by_norm:
            orig_by_norm[norm] = (k, v)
    alt_by_norm: dict[str, tuple[str, Any]] = {}
    for k, v in alt_map.items():
        norm = _normalize_spec_key(k)
        if norm and norm not in alt_by_norm:
            alt_by_norm[norm] = (k, v)

    # Preserve order: original keys first (in their input order),
    # then any alt-only keys
    seen: set[str] = set()
    ordered_norms: list[str] = []
    for k in orig_map.keys():
        norm = _normalize_spec_key(k)
        if norm and norm not in seen:
            seen.add(norm)
            ordered_norms.append(norm)
    for k in alt_map.keys():
        norm = _normalize_spec_key(k)
        if norm and norm not in seen:
            seen.add(norm)
            ordered_norms.append(norm)

    diff: list[dict[str, Any]] = []
    for norm in ordered_norms:
        orig_entry = orig_by_norm.get(norm)
        alt_entry = alt_by_norm.get(norm)

        # Prefer the original product's casing for display
        display_key = orig_entry[0] if orig_entry else (
            alt_entry[0] if alt_entry else ""
        )
        orig_val = orig_entry[1] if orig_entry else None
        alt_val = alt_entry[1] if alt_entry else None

        orig_str = str(orig_val).strip() if orig_val not in (None, "") else None
        alt_str = str(alt_val).strip() if alt_val not in (None, "") else None

        if orig_str is None and alt_str is None:
            continue  # both empty — skip

        if orig_str is None:
            status = "new"
        elif alt_str is None:
            status = "missing"
        elif orig_str.lower() == alt_str.lower():
            status = "same"
        else:
            status = "different"

        diff.append({
            "key": display_key,
            "original": orig_str,
            "alternative": alt_str,
            "status": status,
            "difference": _compute_spec_difference(orig_str, alt_str, status),
        })

    return diff


# ---------------------------------------------------------------------------
# Helpers: text builders
# ---------------------------------------------------------------------------


def product_to_text(p: dict) -> str:
    """Flatten a product row into a single text string for embedding / reranking."""
    pn = (p.get("manufacturer_part_number") or "").strip()
    name = (p.get("name") or "").strip()
    desc = (p.get("description") or "").strip()
    series = (p.get("series") or "").strip()
    family = (p.get("family") or "").strip()
    specs = _parse_specs(p.get("specifications"))

    parts: list[str] = []
    if pn:
        parts.append(f"Part number: {pn}.")
    if name:
        parts.append(f"Name: {name}.")
    if desc:
        parts.append(f"Description: {desc}.")
    if series:
        parts.append(f"Series: {series}.")
    if family:
        parts.append(f"Family: {family}.")
    if specs:
        spec_lines = [f"{k}: {v}" for k, v in specs.items() if k and v]
        if spec_lines:
            parts.append("Specifications: " + "; ".join(spec_lines) + ".")
    return " ".join(parts)


_KEY_EXPANSIONS = {
    "Protect. rating/installation pos.": "Protection rating / Installation position",
    "Approvals/markings": "Approvals / Markings",
    "EMC immunity/emission": "EMC immunity / emission",
    "Vibration/shock resistance": "Vibration / Shock resistance",
    "Pos.": "Position",
    "Temp.": "Temperature",
}

_FILLER_VALUE_SUBSTRINGS = (
    "no address or configuration setting",
)

_RANGE_RE = re.compile(r"\s*(?:\.{3}|…)\s*")


def _clean_key(key: str) -> str:
    """Expand abbreviated keys into full readable form."""
    k = key.strip()
    if k in _KEY_EXPANSIONS:
        return _KEY_EXPANSIONS[k]
    return k


def _clean_value(val: str) -> str:
    """Clean numeric ranges and stray punctuation in a spec value."""
    v = str(val).strip()
    # Replace "..." or "…" with " to "
    v = _RANGE_RE.sub(" to ", v)
    # Collapse multiple spaces
    v = re.sub(r"\s{2,}", " ", v)
    return v.strip()


def _is_filler_spec(key: str, value: str) -> bool:
    """Drop generic filler specs that don't describe real capability."""
    v = str(value).lower()
    for needle in _FILLER_VALUE_SUBSTRINGS:
        if needle in v:
            return True
    return False


def _split_compound_value(value: str) -> list[str]:
    """Split compound values like 'ATEX: ... IECEx: ...' into separate lines."""
    v = str(value).strip()
    # Detect compound patterns: <LABEL>: ... <LABEL>: ...
    parts = re.split(r"\s+(?=(?:ATEX|IECEx|UL|CE|CCC|DNV)\s*:)", v)
    if len(parts) > 1:
        return [p.strip() for p in parts if p.strip()]
    return [v]


def _compact_specs(specs: Any, max_items: int = 50, max_val: int = 200) -> str:
    """Pretty-print specs for the LLM context window — cleans data inline."""
    d = _parse_specs(specs)
    if not d:
        return "n/a"
    lines = []
    count = 0
    for k, v in d.items():
        if count >= max_items:
            break
        if not k or v in (None, "", "n/a", "N/A"):
            continue
        val_str = str(v).strip()
        if not val_str or _is_filler_spec(k, val_str):
            continue

        clean_k = _clean_key(k)
        # Split compound values onto multiple lines
        sub_values = _split_compound_value(val_str)
        for sv in sub_values:
            sv_clean = _clean_value(sv)
            if len(sv_clean) > max_val:
                sv_clean = sv_clean[: max_val - 1] + "…"
            lines.append(f"      - {clean_k}: {sv_clean}")
            count += 1
    if len(d) > count:
        # only mention if we actually truncated
        remaining = len(d) - count
        if remaining > 0 and count >= max_items:
            lines.append(f"      - (+{remaining} more specs)")
    return "\n" + "\n".join(lines) if lines else "n/a"


def format_context(products: list[dict[str, Any]]) -> str:
    """Build a numbered catalog block that gets injected into the LLM prompt.
    Only fields with real values are included — null/empty fields are dropped."""
    if not products:
        return "(no matching products were retrieved for this query)"
    blocks = []
    for i, p in enumerate(products, 1):
        header_lines = [
            f"[{i}] {p['name']}  (P/N: {p['manufacturer_part_number']})"
        ]
        score = p.get("rerank_score")
        if score is not None:
            header_lines.append(f"    Reranker score: {score:+.3f}")

        # Each metadata field only shown if it has a real value
        meta_lines: list[str] = []

        price = p.get("price")
        currency = (p.get("currency") or "").strip()
        if price is not None:
            meta_lines.append(f"    Price: {price} {currency}".rstrip())

        lifecycle = (p.get("lifecycle") or "").strip()
        if lifecycle and lifecycle.lower() != "unknown":
            meta_lines.append(f"    Lifecycle: {lifecycle}")

        in_stock = p.get("in_stock")
        if in_stock is not None:
            meta_lines.append(
                f"    In stock: {'Yes' if in_stock else 'No'}"
            )

        desc = (p.get("description") or "").strip()
        if desc:
            meta_lines.append(f"    Description: {desc}")

        series = (p.get("series") or "").strip()
        if series:
            meta_lines.append(f"    Series: {series}")

        family = (p.get("family") or "").strip()
        if family:
            meta_lines.append(f"    Family: {family}")

        # 'specifications' here is the cleaned/formatted JSONB
        # (aliased from specifications_formatted in PRODUCT_COLUMNS).
        specs_block = _compact_specs(p.get("specifications"))
        if specs_block != "n/a":
            meta_lines.append(f"    Specs:{specs_block}")

        block = "\n".join(header_lines + meta_lines)
        blocks.append(block)
    return "\n\n".join(blocks)


# ---------------------------------------------------------------------------
# Retrieval: exact part-number lookup (only products WITH embeddings)
# ---------------------------------------------------------------------------


def lookup_by_code(message: str) -> list[dict[str, Any]]:
    """Regex-match part numbers in the message, then look them up in Supabase.
    Only returns products that have an embedding."""
    tokens = PRODUCT_CODE_RE.findall(message)
    tokens = [t for t in tokens if any(ch.isdigit() for ch in t) and len(t) >= 4]
    if not tokens:
        return []
    filters = []
    for t in tokens:
        filters.append(f"manufacturer_part_number.ilike.%{t}%")
    try:
        res = (
            supabase.table("products")
            .select(PRODUCT_COLUMNS)
            .or_(",".join(filters))
            .not_.is_("embedding", "null")
            .limit(5)
            .execute()
        )
        return res.data or []
    except Exception:
        return []


# ---------------------------------------------------------------------------
# Retrieval: semantic (vector) search — already filters embedding is not null
# ---------------------------------------------------------------------------


def semantic_search(message: str, k: int) -> list[dict[str, Any]]:
    query_vec = embedder.encode(
        QUERY_INSTRUCTION + message, normalize_embeddings=True
    ).tolist()
    rpc = supabase.rpc(
        "match_products",
        {"query_embedding": query_vec, "match_count": k},
    ).execute()
    return rpc.data or []


def semantic_search_in_category(
    message: str, k: int, category_id: str
) -> list[dict[str, Any]]:
    """Same as semantic_search but restricted to a single category.
    Used by /retrofit so the suggested replacement is from the same product
    family (e.g. a Panel PC won't be replaced by an HMI)."""
    query_vec = embedder.encode(
        QUERY_INSTRUCTION + message, normalize_embeddings=True
    ).tolist()
    rpc = supabase.rpc(
        "match_products_by_category",
        {
            "query_embedding": query_vec,
            "match_count": k,
            "category_filter": category_id,
        },
    ).execute()
    return rpc.data or []


# ---------------------------------------------------------------------------
# Reranking
# ---------------------------------------------------------------------------


def fetch_full_rows(ids: list[str]) -> dict[str, dict]:
    if not ids:
        return {}
    res = (
        supabase.table("products")
        .select(PRODUCT_COLUMNS)
        .in_("id", ids)
        .not_.is_("embedding", "null")
        .execute()
    )
    return {r["id"]: r for r in (res.data or [])}


def rerank_pool(
    query: str, candidates: list[dict[str, Any]], top_k: int
) -> list[dict[str, Any]]:
    if not candidates:
        return []
    full = fetch_full_rows([c["id"] for c in candidates])
    pairs = []
    valid_candidates = []
    for c in candidates:
        row = full.get(c["id"])
        if row is None:
            continue
        pairs.append((query, product_to_text(row)))
        valid_candidates.append(c)
    if not pairs:
        return []
    scores = reranker.predict(pairs)
    scored = sorted(
        zip(scores, valid_candidates), key=lambda x: float(x[0]), reverse=True
    )[:top_k]
    out = []
    for score, c in scored:
        merged = dict(c)
        merged.update(full.get(c["id"]) or {})
        merged["rerank_score"] = float(score)
        out.append(merged)
    return out


# ---------------------------------------------------------------------------
# Chat history (Supabase chat_messages table)
# ---------------------------------------------------------------------------


def session_owner(session_id: str) -> str | None:
    res = (
        supabase.table("chat_messages")
        .select("user_id")
        .eq("session_id", session_id)
        .limit(1)
        .execute()
    )
    rows = res.data or []
    return rows[0]["user_id"] if rows else None


def load_history(user_id: str, session_id: str) -> list[dict[str, str]]:
    res = (
        supabase.table("chat_messages")
        .select("role,content,created_at")
        .eq("user_id", user_id)
        .eq("session_id", session_id)
        .order("created_at", desc=True)
        .limit(MAX_HISTORY_TURNS * 2)
        .execute()
    )
    rows = res.data or []
    rows.reverse()
    return [
        {"role": r["role"], "content": unpack_history_content(r["content"])}
        for r in rows
    ]


def load_retrofit_history(
    user_id: str, session_id: str, turns: int = 3
) -> list[dict[str, str]]:
    """Load the latest N message pairs for the retrofit thread.
    Strategy:
      1. First fetch up to (turns * 2) messages of type 'retrofit_chat'.
      2. If that already gives us enough messages, use them as-is.
      3. Otherwise, top up with the most recent 'retrofit' messages
         until we hit the limit.
    """
    limit = turns * 2

    # Step 1: latest retrofit_chat messages
    chat_res = (
        supabase.table("chat_messages")
        .select("role,content,created_at")
        .eq("user_id", user_id)
        .eq("session_id", session_id)
        .eq("type", "retrofit_chat")
        .order("created_at", desc=True)
        .limit(limit)
        .execute()
    )
    chat_rows = chat_res.data or []

    # Step 2: only query retrofit if retrofit_chat doesn't fill the budget
    rows = list(chat_rows)
    if len(chat_rows) < limit:
        remaining = limit - len(chat_rows)
        retrofit_res = (
            supabase.table("chat_messages")
            .select("role,content,created_at")
            .eq("user_id", user_id)
            .eq("session_id", session_id)
            .eq("type", "retrofit")
            .order("created_at", desc=True)
            .limit(remaining)
            .execute()
        )
        rows.extend(retrofit_res.data or [])

    # Sort all messages chronologically (oldest first) for the LLM
    rows.sort(key=lambda r: r["created_at"])
    return [
        {"role": r["role"], "content": unpack_history_content(r["content"])}
        for r in rows
    ]


def save_turn(
    user_id: str,
    session_id: str,
    user_msg: str,
    assistant_msg: str,
    title: str | None = None,
    type: str = "chat",
) -> None:
    user_row: dict[str, Any] = {
        "user_id": user_id,
        "session_id": session_id,
        "role": "user",
        "content": user_msg,
        "type": type,
    }
    if title:
        user_row["title"] = title

    supabase.table("chat_messages").insert(
        [
            user_row,
            {
                "user_id": user_id,
                "session_id": session_id,
                "role": "assistant",
                "content": assistant_msg,
                "type": type,
            },
        ]
    ).execute()


def record_usage(
    user_id: str,
    usage_type: str,
    prompt_tokens: int,
    completion_tokens: int,
) -> None:
    """Increment today's row in `usage` for (user_id, type) by the given
    token counts and bump message_count by 1. Uses a Postgres RPC
    (increment_usage) so the upsert + increment is atomic — see migration
    0011.

    `usage_type` must be 'ask_rover' or 'project_studio' (Postgres CHECK
    constraint enforces it).

    Failures are swallowed: a usage-tracking write should never break a
    successful chat or doc generation. The Analytics page just won't see
    this turn until the next successful write.
    """
    try:
        supabase.rpc(
            "increment_usage",
            {
                "p_user_id": user_id,
                "p_type": usage_type,
                "p_prompt_tokens": int(prompt_tokens or 0),
                "p_completion_tokens": int(completion_tokens or 0),
            },
        ).execute()
    except Exception as exc:
        print(f"[usage] record failed for user {user_id} ({usage_type}): {exc}")


# ---------------------------------------------------------------------------
# Prompt construction
# ---------------------------------------------------------------------------


def build_retrieval_query(
    history: list[dict[str, str]], current_message: str
) -> str:
    past_user_msgs = [
        m["content"] for m in history if m["role"] == "user"
    ][-RETRIEVAL_HISTORY_USERS:]
    return " | ".join(past_user_msgs + [current_message])


ANSWER_MARKER = "## Answer"

RETROFIT_CHAT_SYSTEM_PROMPT = """\
You are continuing a retrofit (product replacement) conversation.

Earlier in this session the user discussed replacing one product with another.
The conversation history below contains:
  - The ORIGINAL product (with full specifications),
  - The SUGGESTED replacement (with full specifications),
  - An engineer's note about substituting one for the other,
  - Any prior follow-up questions and answers.

Conversational behavior (very important):
  - Match the user's energy. Short message → short reply.
  - For greetings ("hi"), thanks ("thanks", "ok thank you", "thank you \
for the update"), acknowledgements ("ok", "got it"), and farewells \
("bye", "no thanks", "no thank you"), respond in ONE short, natural \
sentence. Examples: "You're welcome!", "Glad I could help.", "Anytime."
  - Do NOT push for more questions. Banned phrases (and any variants): \
"Do you have any other questions?", "Feel free to ask anytime.", "Let me \
know if you need anything else.", "Please let us know if any other \
questions arise."
  - Do NOT repeat the original or replacement product names / part \
numbers in casual replies. If the user says "thank you", just say \
"You're welcome." — never add "...regarding the TX1250 (P/N: TX1250) and \
its replacement..." or similar.
  - Do NOT re-summarize the previous answer when the user is just \
acknowledging it.
  - When the user clearly ends the conversation ("no thanks", "that's \
all", "bye"), reply briefly and STOP. Do not propose follow-ups.

Technical answer rules (apply only when the user asks a real product/spec \
question):
  - Answer using ONLY information present in the conversation history \
above.
  - Do NOT search the catalog. Do NOT introduce new products. Do NOT \
invent specifications or part numbers.
  - If the requested information is not in the history, say so honestly \
(e.g. "That spec isn't in the previously discussed products").
  - Keep replies concise and technical.
  - When citing a product TECHNICALLY (giving specs, comparing, \
recommending), include its name AND part number. In casual replies, do \
NOT cite products at all.

Tone: professional but warm. Brevity over completeness.
"""


RETROFIT_SYSTEM_PROMPT = """\
You are a product retrofit specialist for an industrial automation catalog.

The user wants to replace an ORIGINAL product with a SUGGESTED replacement
from the catalog. Your job: write a short, actionable note for the engineer
covering what to verify before substituting.

The note should answer:
  - Which key specs differ between the two products?
  - What must the engineer check before swapping (voltage, current, \
dimensions, mounting, protocol, software, environmental rating, etc.)?
  - Are there any clear risks or compatibility concerns?
  - Which specs match well, so the engineer can stop worrying about them?

Hard rules:
  - Use ONLY information present in the provided catalog block.
  - NEVER invent specs, part numbers, or capabilities.
  - Always cite both products by name AND part number.
  - Keep the note concise (3-6 sentences). It is engineering guidance, \
not a marketing pitch.

Tone: professional, technical, action-oriented.
"""


def build_grounded_prompt(message: str, products: list[dict[str, Any]]) -> str:
    return (
        f"CATALOG (top {len(products)} reranked matches — already cleaned; "
        f"render exactly the fields shown, no extras):\n"
        f"{format_context(products)}\n\n"
        f"USER MESSAGE: {message}\n\n"
        "Identify the intent:\n"
        "  - DETAIL LOOKUP: user is asking for the technical details of a "
        "specific product.\n"
        "  - RECOMMENDATION: user is describing requirements and wants a "
        "product suggestion.\n"
        "  - REPLACEMENT REQUEST: user is asking for a replacement, "
        "substitute, alternative, equivalent, cross-reference, or "
        "drop-in for a SPECIFIC named/part-numbered product (phrases "
        "like 'replacement for', 'substitute for', 'alternative to', "
        "'equivalent of', 'similar to', 'instead of'). This chat path "
        "does NOT search for replacements — it only knows the named "
        "product itself. Handle per rule 6 below.\n\n"
        "STRICT RULES — do not violate:\n"
        "  1. Render ONLY the fields and specs that appear in the catalog "
        "block above. If a field is not in the catalog, do NOT mention it. "
        "Never write 'n/a', 'null', 'unknown', or 'not specified'.\n"
        "  2. Each field on its own bullet line. Do NOT concatenate fields "
        "on the same line.\n"
        "  3. Do NOT invent or guess values. If you are not 100% confident "
        "a field exists in the catalog, leave it out.\n"
        "  4. Keep the spec keys and values EXACTLY as shown in the catalog "
        "(they have already been cleaned).\n"
        "  5. Answer DIRECTLY. Do NOT preface the response with phrases "
        "like 'The user is asking...', 'I will provide...', 'Sure, here are...', "
        "or any restatement of intent. Do NOT include a 'Reasoning' or "
        "'Thinking' section. Start the response with the product name "
        "header below — EXCEPT for REPLACEMENT REQUEST, where rule 6 "
        "applies.\n"
        "  6. REPLACEMENT REQUEST handling: NEVER claim a different "
        "product in the catalog is a replacement. The catalog block "
        "above is the product the user named, not an alternative. "
        "Begin the response with EXACTLY this single line (no extra "
        "preamble, no formatting):\n"
        "       I can't suggest a replacement for that product, but "
        "here are its technical details for your reference:\n"
        "     Then leave a blank line and continue with the same "
        "product card + Specifications table used for DETAIL LOOKUP "
        "(the format block below). Do NOT propose any alternate part "
        "number, equivalent series, or 'similar product' under any "
        "phrasing.\n\n"
        "Format your response EXACTLY like this (no preamble, no header "
        "before the product name — except for REPLACEMENT REQUEST, "
        "which prepends the single line from rule 6):\n"
        "  **<Product name>**\n"
        "  - **Part number:** <pn>\n"
        "  - **Lifecycle:** <value>     (only if shown in catalog)\n"
        "  - **In stock:** <Yes/No>     (only if shown in catalog)\n"
        "  - **Price:** <value>         (only if shown in catalog)\n"
        "  - **Series:** <value>        (only if shown in catalog)\n"
        "  - **Family:** <value>        (only if shown in catalog)\n"
        "  - **Description:** <value>   (only if shown in catalog)\n\n"
        "  For DETAIL LOOKUP and REPLACEMENT REQUEST, follow the header "
        "above with:\n"
        "    **Specifications**\n"
        "    | Specification | Value |\n"
        "    |---|---|\n"
        "    | <key from catalog> | <value from catalog> |\n"
        "    ... (one row per spec listed in catalog)\n\n"
        "  For RECOMMENDATION, follow the header with a short paragraph "
        "citing only the specs that drove the decision."
    )


def strip_reasoning(text: str) -> str:
    if ANSWER_MARKER in text:
        return text.split(ANSWER_MARKER, 1)[1].strip()
    return text.strip()


def _build_usage(raw_usage: dict[str, Any]) -> TokenUsage:
    prompt_tokens = int(raw_usage.get("prompt_tokens", 0))
    completion_tokens = int(raw_usage.get("completion_tokens", 0))
    total_tokens = int(
        raw_usage.get("total_tokens", prompt_tokens + completion_tokens)
    )
    percent_used = (
        (total_tokens / CONTEXT_WINDOW) * 100.0 if CONTEXT_WINDOW else 0.0
    )
    return TokenUsage(
        prompt_tokens=prompt_tokens,
        completion_tokens=completion_tokens,
        total_tokens=total_tokens,
        context_window=CONTEXT_WINDOW,
        percent_used=round(percent_used, 1),
        tokens_remaining=CONTEXT_WINDOW - total_tokens,
        near_limit=percent_used >= NEAR_LIMIT_PCT,
        suggest_new_chat=percent_used >= SUGGEST_NEW_CHAT_PCT,
    )


# ---------------------------------------------------------------------------
# Title generation (only for the first message of a new session)
# ---------------------------------------------------------------------------


async def generate_title(user_message: str) -> str:
    """Ask the LLM to produce a short chat title from the first user message."""
    try:
        async with httpx.AsyncClient(timeout=30) as client:
            r = await client.post(
                f"{OLLAMA_URL}/chat/completions",
                json={
                    "model": LLM_MODEL,
                    "messages": [
                        {
                            "role": "system",
                            "content": (
                                "Generate a short title (max 8 words) for a chat "
                                "that starts with the following user message. "
                                "Return ONLY the title text, nothing else. "
                                "No quotes, no punctuation at the end."
                            ),
                        },
                        {"role": "user", "content": user_message},
                    ],
                    "temperature": 0.3,
                },
            )
            r.raise_for_status()
            body = r.json()
            return body["choices"][0]["message"]["content"].strip().strip('"\'')
    except Exception:
        # Fallback: truncate the user message
        truncated = user_message[:60].strip()
        if len(user_message) > 60:
            truncated += "…"
        return truncated


# ---------------------------------------------------------------------------
# Triage: lightweight pre-filter LLM call (no retrieval)
# ---------------------------------------------------------------------------


# Only the last ~2 user/assistant pairs are sent to triage. Enough to
# resolve "what is the input voltage?" → "for which product?" vs. an
# implicit follow-up about a recently-named product, but not so much
# history that triage becomes slow.
TRIAGE_HISTORY_TURNS = 4


# JSON schema for the triage output — used when LLM_JSON_MODE=schema
# (LM Studio, llama-server, newer OpenAI). Strict-enum on "decision"
# means the model is mechanically constrained to one of the three
# values, so we never need to parse free-form text on this path.
TRIAGE_JSON_SCHEMA: dict[str, Any] = {
    "name": "triage_decision",
    "strict": True,
    "schema": {
        "type": "object",
        "properties": {
            "decision": {
                "type": "string",
                "enum": ["reject", "approve", "confused"],
            },
            "response": {"type": "string"},
        },
        "required": ["decision", "response"],
        "additionalProperties": False,
    },
}


def _triage_response_format() -> dict[str, Any] | None:
    """Build the response_format payload for the configured backend."""
    if LLM_JSON_MODE == "object":
        return {"type": "json_object"}
    if LLM_JSON_MODE == "schema":
        return {"type": "json_schema", "json_schema": TRIAGE_JSON_SCHEMA}
    return None


async def triage_query(
    user_message: str,
    history: list[dict[str, str]],
) -> tuple[str, str, dict[str, int]]:
    """Ask a small LLM whether the message needs catalog retrieval.

    Returns (decision, response_text, usage_dict) where decision is one
    of "reject" | "approve" | "confused". On ANY failure (HTTP error,
    missing/empty response, bad JSON, unknown decision value), returns
    ("confused", "", {}) so the caller falls through to the full
    retrieval pipeline. Triage must never break the chat path.
    """
    recent_history = history[-TRIAGE_HISTORY_TURNS:] if history else []
    messages: list[dict[str, str]] = [
        {"role": "system", "content": TRIAGE_SYSTEM_PROMPT}
    ]
    messages.extend(recent_history)
    messages.append({"role": "user", "content": user_message})

    payload: dict[str, Any] = {
        "model": LLM_MODEL,
        "messages": messages,
        "temperature": 0.1,
        "stream": False,
    }
    # Use whatever JSON-output mode the backend supports
    # (off / object / schema). Schema mode forces a valid
    # {decision, response} object — preferred for small models.
    response_format = _triage_response_format()
    if response_format is not None:
        payload["response_format"] = response_format

    try:
        async with httpx.AsyncClient(timeout=30) as client:
            r = await client.post(
                f"{OLLAMA_URL}/chat/completions",
                json=payload,
            )
            r.raise_for_status()
            body = r.json()
    except Exception:
        return ("confused", "", {})

    if not isinstance(body, dict):
        return ("confused", "", {})

    # Token usage for this call — caller merges into the final usage payload.
    raw_usage = body.get("usage") or {}
    usage_dict: dict[str, int] = {}
    if isinstance(raw_usage, dict):
        usage_dict = {
            "prompt_tokens": int(raw_usage.get("prompt_tokens", 0) or 0),
            "completion_tokens": int(raw_usage.get("completion_tokens", 0) or 0),
            "total_tokens": int(raw_usage.get("total_tokens", 0) or 0),
        }

    choices = body.get("choices") or []
    if not choices:
        return ("confused", "", usage_dict)
    content = ((choices[0].get("message") or {}).get("content") or "").strip()
    if not content:
        return ("confused", "", usage_dict)

    # Reuse the JSON parser from the retrofit path — handles markdown
    # fences and stray surrounding text.
    parsed = parse_llm_retrofit_json(content)
    decision = parsed.get("decision")
    response_text = parsed.get("response") or ""

    if decision not in ("reject", "approve", "confused"):
        return ("confused", "", usage_dict)
    if decision == "reject" and not str(response_text).strip():
        # Triage said "reject" but produced no text — fall through to
        # the full pipeline so the user always gets a real answer.
        return ("confused", "", usage_dict)
    return (decision, str(response_text), usage_dict)


# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------


def _sse(event: dict[str, Any]) -> str:
    """Serialize a single Server-Sent Event chunk."""
    return f"data: {json.dumps(event, ensure_ascii=False)}\n\n"


@router.post("/chat")
@limiter.limit("30/minute")
async def chat(
    request: Request,
    req: ChatRequest,
    auth_user_id: str = Depends(require_user),
) -> StreamingResponse:
    # JWT is the source of truth for caller identity. We ignore any user_id
    # that might have been put in the request body — defends against IDOR.
    user_id = auth_user_id
    is_new_session = req.session_id is None
    session_id = req.session_id or str(uuid.uuid4())

    if req.type not in ("chat", "retrofit_chat"):
        raise HTTPException(
            status_code=400,
            detail="type must be 'chat' or 'retrofit_chat'",
        )

    # ---- session auth + history ----
    # type=chat → full chat history
    # type=retrofit_chat → only the last 2-3 retrofit messages from this session
    history: list[dict[str, str]] = []
    if req.session_id:
        owner = session_owner(req.session_id)
        if owner is not None and owner != user_id:
            raise HTTPException(
                status_code=403,
                detail="This session belongs to a different user.",
            )
        if req.type == "retrofit_chat":
            history = load_retrofit_history(user_id, req.session_id, turns=3)
        else:
            history = load_history(user_id, req.session_id)

    # ---- Triage gate ----
    # For type=chat, ask a small LLM whether the message needs catalog
    # retrieval at all. "reject" → triage produced the reply itself,
    # skip embedding + vector search + rerank + main LLM.
    # "approve" / "confused" → fall through to the existing pipeline.
    # Any triage failure degrades to "confused" (safe default).
    triage_decision: str = "approve"
    triage_response: str = ""
    triage_usage: dict[str, int] = {}
    if req.type == "chat":
        triage_decision, triage_response, triage_usage = await triage_query(
            req.message, history
        )

    products: list[dict[str, Any]] = []

    if req.type == "retrofit_chat":
        # No retrieval — answer purely from the retrofit-thread memory.
        user_prompt = req.message
        system_for_call = RETROFIT_CHAT_SYSTEM_PROMPT
    elif triage_decision == "reject":
        # Triage handled it. No retrieval, no main LLM call —
        # event_stream below emits triage_response directly.
        user_prompt = ""
        system_for_call = ""
    else:
        # Normal chat — run hybrid retrieval (exact + semantic + rerank).
        retrieval_query = build_retrieval_query(history, req.message)

        exact_hits = lookup_by_code(req.message)
        semantic = semantic_search(retrieval_query, req.candidate_pool)

        seen: set[str] = set()
        pool: list[dict[str, Any]] = []
        for p in exact_hits + semantic:
            if p["id"] not in seen:
                pool.append(p)
                seen.add(p["id"])

        reranked = rerank_pool(retrieval_query, pool, req.top_k)

        final: list[dict[str, Any]] = []
        final_ids: set[str] = set()
        for p in exact_hits:
            if p["id"] not in final_ids:
                final.append(p)
                final_ids.add(p["id"])
        for p in reranked:
            if p["id"] not in final_ids:
                final.append(p)
                final_ids.add(p["id"])
        products = final[: max(req.top_k, len(exact_hits))]

        top_score = max(
            (p.get("rerank_score", 0.0) for p in products), default=0.0
        )
        has_confident_match = bool(exact_hits) or top_score >= RERANK_THRESHOLD

        if has_confident_match:
            user_prompt = build_grounded_prompt(req.message, products)
        else:
            user_prompt = req.message
            products = []
        system_for_call = SYSTEM_PROMPT

    # ---- LLM messages ----
    messages: list[dict[str, str]] = [
        {"role": "system", "content": system_for_call}
    ]
    messages.extend(history)
    messages.append({"role": "user", "content": user_prompt})

    # Kick off title generation in parallel with the LLM stream so the
    # first response doesn't pay for a sequential title call.
    title_task: asyncio.Task[str] | None = None
    if is_new_session:
        title_task = asyncio.create_task(generate_title(req.message))

    show_reasoning = req.show_reasoning
    req_type = req.type

    async def event_stream():
        # 1) Send meta event first — products + session_id so the UI can
        #    render the product cards immediately, before any tokens.
        yield _sse({
            "type": "meta",
            "session_id": session_id,
            "products": products,
        })

        # REJECT path: triage already produced the full reply. Stream it
        # as one token chunk, then finalize (title + save + usage + done).
        if triage_decision == "reject":
            yield _sse({"type": "token", "content": triage_response})

            # For reject the response is instant — don't make the user
            # wait for the LLM title call to finish. Cancel it and use a
            # truncated message as the title (same shape as
            # generate_title()'s fallback path).
            title: str | None = None
            if title_task is not None:
                title_task.cancel()
                try:
                    await title_task
                except (asyncio.CancelledError, Exception):
                    pass
                fallback = req.message[:60].strip()
                if len(req.message) > 60:
                    fallback += "…"
                title = fallback or None

            try:
                save_turn(
                    user_id, session_id, req.message, triage_response,
                    title=title, type=req_type,
                )
            except Exception as e:
                yield _sse({
                    "type": "error",
                    "message": f"Failed to save chat turn: {e}",
                })
                return

            usage = _build_usage(triage_usage)
            record_usage(
                user_id=user_id,
                usage_type="ask_rover",
                prompt_tokens=usage.prompt_tokens,
                completion_tokens=usage.completion_tokens,
            )
            yield _sse({
                "type": "done",
                "title": title,
                "usage": usage.model_dump(),
            })
            return

        full_raw = ""        # entire LLM output, used for DB save
        usage_payload: dict[str, Any] = {}

        try:
            async with httpx.AsyncClient(timeout=120) as client:
                async with client.stream(
                    "POST",
                    f"{OLLAMA_URL}/chat/completions",
                    json={
                        "model": LLM_MODEL,
                        "messages": messages,
                        "temperature": 0.2,
                        "stream": True,
                    },
                ) as resp:
                    if resp.status_code >= 400:
                        body_text = (await resp.aread()).decode("utf-8", "replace")
                        yield _sse({
                            "type": "error",
                            "message": f"LLM call failed ({resp.status_code}): {body_text[:300]}",
                        })
                        return

                    async for line in resp.aiter_lines():
                        if not line:
                            continue
                        if not line.startswith("data:"):
                            continue
                        data_str = line[5:].strip()
                        if data_str == "[DONE]":
                            break
                        try:
                            chunk = json.loads(data_str)
                        except (ValueError, TypeError):
                            continue

                        # Capture usage when the server emits it (final chunk).
                        if isinstance(chunk.get("usage"), dict):
                            usage_payload = chunk["usage"]

                        choices = chunk.get("choices") or []
                        if not choices:
                            continue
                        delta = (choices[0].get("delta") or {}).get("content") or ""
                        if not delta:
                            continue

                        full_raw += delta
                        yield _sse({"type": "token", "content": delta})
        except httpx.HTTPError as e:
            yield _sse({"type": "error", "message": f"LLM stream failed: {e}"})
            return

        # Finalize: title, DB save, usage, done event.
        title: str | None = None
        if title_task is not None:
            try:
                title = await title_task
            except Exception:
                title = None

        # DB save: store the clean answer (reasoning section stripped) when
        # show_reasoning is off, otherwise the full raw output.
        clean_answer = full_raw if show_reasoning else strip_reasoning(full_raw)
        try:
            save_turn(
                user_id, session_id, req.message, clean_answer,
                title=title, type=req_type,
            )
        except Exception as e:
            yield _sse({
                "type": "error",
                "message": f"Failed to save chat turn: {e}",
            })
            return

        # Combine triage call tokens (if any) with the main LLM call
        # tokens so usage reflects everything we spent on this turn.
        if triage_usage:
            merged = dict(usage_payload)
            merged["prompt_tokens"] = (
                int(merged.get("prompt_tokens", 0) or 0)
                + triage_usage.get("prompt_tokens", 0)
            )
            merged["completion_tokens"] = (
                int(merged.get("completion_tokens", 0) or 0)
                + triage_usage.get("completion_tokens", 0)
            )
            merged["total_tokens"] = (
                int(merged.get("total_tokens", 0) or 0)
                + triage_usage.get("total_tokens", 0)
            )
            usage_payload = merged

        usage = _build_usage(usage_payload)
        record_usage(
            user_id=user_id,
            usage_type="ask_rover",
            prompt_tokens=usage.prompt_tokens,
            completion_tokens=usage.completion_tokens,
        )

        yield _sse({
            "type": "done",
            "title": title,
            "usage": usage.model_dump(),
        })

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",  # disable proxy buffering (nginx etc.)
        },
    )


# ---------------------------------------------------------------------------
# Retrofit endpoint
# ---------------------------------------------------------------------------


def build_retrofit_prompt(
    original: dict[str, Any],
    suggested: dict[str, Any],
) -> str:
    """Ask the LLM to return STRICT JSON containing:
      - original_specifications_formatted: cleaned spec key→value map
      - recommended_specifications_formatted: cleaned spec key→value map
      - llm_spec_similarities: spec key → float 0.0..1.0 (LLM's own judgment)
      - answer: 3-6 sentence engineer's note

    Keys must be preserved from the input so we can merge the LLM's
    per-spec similarity scores with the embedding-based scores by key.
    """
    orig_specs = _parse_specs(original.get("specifications"))
    sugg_specs = _parse_specs(suggested.get("specifications"))
    return (
        "ORIGINAL PRODUCT (the one being replaced):\n"
        f"  Name: {original.get('name') or ''}\n"
        f"  Part Number: {original.get('manufacturer_part_number') or ''}\n"
        f"  Specifications: {json.dumps(orig_specs, ensure_ascii=False)}\n\n"
        "SUGGESTED REPLACEMENT:\n"
        f"  Name: {suggested.get('name') or ''}\n"
        f"  Part Number: {suggested.get('manufacturer_part_number') or ''}\n"
        f"  Specifications: {json.dumps(sugg_specs, ensure_ascii=False)}\n\n"
        "Return STRICT JSON with this EXACT shape (no preamble, no markdown "
        "fencing, no commentary outside the JSON object):\n"
        "{\n"
        '  "original_specifications_formatted": { "<key>": "<cleaned value>", ... },\n'
        '  "recommended_specifications_formatted": { "<key>": "<cleaned value>", ... },\n'
        '  "llm_spec_judgments": {\n'
        '    "<key>": {\n'
        '      "status": "<same|different|missing|new>",\n'
        '      "similarity": <float 0.0 to 1.0>\n'
        '    },\n'
        '    ...\n'
        '  },\n'
        '  "answer": "<3-6 sentence engineer note>"\n'
        "}\n\n"
        "Rules:\n"
        "  - Use the EXACT spec keys from the inputs above. Do NOT rename, "
        "merge, or split keys — this is required for downstream merging.\n"
        "  - In *_specifications_formatted, clean the VALUES: expand "
        "abbreviations (e.g. 'Temp.' → 'Temperature'), normalize units, "
        "replace '...' or '…' with ' to ' in ranges, remove filler text "
        "like 'no address or configuration setting'. Keep values concise.\n"
        "  - llm_spec_judgments[key]: provide BOTH a status and a "
        "similarity score for EVERY spec key present in either product.\n"
        "    Status values (exactly one of these strings):\n"
        "      * 'same'      → both products have this key, values are "
        "functionally identical (rounding/whitespace differences are OK)\n"
        "      * 'different' → both products have this key, values differ "
        "in any meaningful way\n"
        "      * 'missing'   → key exists on the ORIGINAL but the "
        "replacement does NOT list it (engineer must investigate)\n"
        "      * 'new'       → key exists on the REPLACEMENT but the "
        "original does NOT list it (extra capability or just extra info)\n"
        "    Similarity scoring: CONTINUOUS judgment from 0.0 (totally "
        "different / no overlap) to 1.0 (functionally identical). Use "
        "the FULL 0.0-1.0 range — express how close the values actually "
        "are, not just whether they're equal. Round to 2 decimals.\n"
        "      * Numeric specs (current, voltage, power, temperature, "
        "frequency, dimensions, weight, response time, etc.) — score by "
        "relative closeness:\n"
        "          - Identical or rounding-equal → 1.00\n"
        "          - Within ~5% of the original → ~0.95\n"
        "          - Within ~10% → ~0.85\n"
        "          - Within ~25% → ~0.65\n"
        "          - About half (~50% of original) → ~0.40\n"
        "          - Order-of-magnitude (~10x) different → ~0.10\n"
        "          - Different sign or vastly different → 0.00\n"
        "          Examples: '2.8 A' vs '2.8 A' → 1.00; '2.8 A' vs "
        "'2.6 A' → 0.93; '2.8 A' vs '2.0 A' → 0.70; '2.8 A' vs "
        "'1.5 A' → 0.40; '2.8 A' vs '0.5 A' → 0.18; '24 V' vs "
        "'12 V' → 0.50; '390 g' vs '95 g' → 0.20.\n"
        "      * Range specs (e.g. '0-10 V', '-20 to 60 °C'):\n"
        "          - Replacement range FULLY covers the original "
        "(same or wider) → 1.00\n"
        "          - Mostly covers (one end within ~10%) → 0.85\n"
        "          - Partial overlap → 0.40-0.60 depending on overlap "
        "fraction\n"
        "          - No overlap → 0.00\n"
        "      * Categorical / text specs (protocol, OS, mounting type, "
        "license code, certification, series, family):\n"
        "          - Exactly the same concept ('EtherCAT' vs 'EtherCAT', "
        "'Windows 10' vs 'Windows 10') → 1.00\n"
        "          - Same family / closely related variant ('EtherCAT' "
        "vs 'EtherCAT P', 'Windows 10' vs 'Windows 11') → 0.75-0.90\n"
        "          - Related but functionally distinct ('EtherCAT' vs "
        "'Profinet', 'TF5200' vs 'TC1270') → 0.20-0.45\n"
        "          - Different concept entirely → 0.00\n"
        "      * Feature list / multi-value specs (comma- or "
        "semicolon-separated lists like 'Special features', "
        "'Interfaces', 'Approvals', 'Communication protocols', "
        "'Operating systems', 'CPU architecture'):\n"
        "          - Split BOTH values into individual items, then "
        "score = (items from ORIGINAL also in REPLACEMENT, "
        "case-insensitive) ÷ (total items in ORIGINAL). Round to 2 "
        "decimals.\n"
        "          - Replacement has every original item → 1.00 (extras "
        "in replacement are bonus, not penalty).\n"
        "          - Replacement has none of the original items → 0.00.\n"
        "          Examples: 'travel distance control, 2 analog "
        "inputs' vs 'travel distance control' → 0.50; 'EtherCAT, "
        "Modbus TCP, Profinet' vs 'EtherCAT, Profinet' → 0.67; "
        "'x86, x64' vs 'x86, x64' → 1.00; 'CE, UL, ATEX' vs "
        "'CE, UL, ATEX, IECEx' → 1.00.\n"
        "      * Enum / Yes-No specs (active/discontinued, yes/no):\n"
        "          - Exact match → 1.00\n"
        "          - Otherwise → 0.00\n"
        "      * For status 'missing' or 'new' (one side has no value): "
        "similarity is always 0.00.\n"
        "    Reminder: 1.00 = functionally identical / safe drop-in. "
        "0.00 = totally different / incompatible. Use intermediate "
        "values to express partial similarity — the score should tell "
        "the engineer at a glance how close the two values are.\n"
        "  - answer: a 3-6 sentence engineering note citing BOTH products "
        "by name + part number. Cover key spec differences, what the "
        "engineer must verify before swapping, any risks, and which specs "
        "match well.\n"
        "  - NEVER invent specs, part numbers, or capabilities not in the "
        "inputs above.\n"
        "  - Output ONLY the JSON object."
    )


# JSON schema for the retrofit LLM output — used when LLM_JSON_MODE=schema
# (LM Studio and newer OpenAI). Defines the exact shape we expect back.
RETROFIT_JSON_SCHEMA: dict[str, Any] = {
    "name": "retrofit_report",
    "strict": True,
    "schema": {
        "type": "object",
        "properties": {
            "original_specifications_formatted": {
                "type": "object",
                "additionalProperties": {"type": "string"},
            },
            "recommended_specifications_formatted": {
                "type": "object",
                "additionalProperties": {"type": "string"},
            },
            "llm_spec_judgments": {
                "type": "object",
                "additionalProperties": {
                    "type": "object",
                    "properties": {
                        "status": {
                            "type": "string",
                            "enum": ["same", "different", "missing", "new"],
                        },
                        "similarity": {"type": "number"},
                    },
                    "required": ["status", "similarity"],
                },
            },
            "answer": {"type": "string"},
        },
        "required": [
            "original_specifications_formatted",
            "recommended_specifications_formatted",
            "llm_spec_judgments",
            "answer",
        ],
    },
}


def _retrofit_response_format() -> dict[str, Any] | None:
    """Return the `response_format` payload appropriate for the configured
    backend, or None if JSON mode is disabled."""
    if LLM_JSON_MODE == "object":
        return {"type": "json_object"}
    if LLM_JSON_MODE == "schema":
        return {
            "type": "json_schema",
            "json_schema": RETROFIT_JSON_SCHEMA,
        }
    return None


def parse_llm_retrofit_json(raw: str) -> dict[str, Any]:
    """Safely parse the LLM's JSON output. Tolerates surrounding whitespace,
    accidental markdown fencing, and returns an empty dict on parse failure
    so the endpoint stays robust."""
    s = (raw or "").strip()
    if s.startswith("```"):
        # Strip ```json ... ``` fencing if the model added it
        s = re.sub(r"^```(?:json)?\s*", "", s)
        s = re.sub(r"\s*```\s*$", "", s)
    try:
        obj = json.loads(s)
        return obj if isinstance(obj, dict) else {}
    except (ValueError, TypeError):
        # Last-ditch: find the first { ... } block
        match = re.search(r"\{.*\}", s, re.DOTALL)
        if match:
            try:
                obj = json.loads(match.group(0))
                return obj if isinstance(obj, dict) else {}
            except (ValueError, TypeError):
                pass
        return {}


@router.post("/retrofit", response_model=RetrofitResponse)
@limiter.limit("20/minute")
async def retrofit(
    request: Request,
    req: RetrofitRequest,
    auth_user_id: str = Depends(require_user),
) -> RetrofitResponse:
    user_id = auth_user_id
    is_new_session = req.session_id is None
    session_id = req.session_id or str(uuid.uuid4())

    # ---- session auth + history ----
    history: list[dict[str, str]] = []
    if req.session_id:
        owner = session_owner(req.session_id)
        if owner is not None and owner != user_id:
            raise HTTPException(
                status_code=403,
                detail="This session belongs to a different user.",
            )
        history = load_history(user_id, req.session_id)

    # ---- Step 1: find the ORIGINAL product ----
    exact_hits = lookup_by_code(req.message)

    original: dict[str, Any] | None = None

    if exact_hits:
        if len(exact_hits) == 1:
            original = exact_hits[0]
        else:
            ranked = rerank_pool(req.message, exact_hits, top_k=1)
            original = ranked[0] if ranked else exact_hits[0]
    else:
        # No exact part-number match — fall back to semantic search
        semantic = semantic_search(req.message, req.candidate_pool)
        if semantic:
            ranked = rerank_pool(req.message, semantic, top_k=1)
            if ranked and ranked[0].get("rerank_score", 0.0) >= RERANK_THRESHOLD:
                original = ranked[0]

    if original is None:
        raise HTTPException(
            status_code=404,
            detail="Could not find the product in our catalog. "
            "Please check the part number or product name.",
        )

    # Fetch full row if we only have partial data
    full = fetch_full_rows([original["id"]])
    if original["id"] in full:
        original.update(full[original["id"]])

    # Title = the original product's part number (NO LLM call)
    title = None
    if is_new_session:
        title = (
            original.get("manufacturer_part_number")
            or original.get("name")
            or req.message[:60]
        )

    # ---- Step 2: find candidate replacements using the original's text ----
    # Replacements must come from the SAME category as the original (e.g. a
    # Panel PC should not be replaced by an HMI). If for some reason the
    # original lacks a category_id, fall back to cross-category search.
    search_text = product_to_text(original)
    original_category_id = original.get("category_id")
    if original_category_id:
        candidates = semantic_search_in_category(
            search_text, req.candidate_pool, original_category_id
        )
    else:
        candidates = semantic_search(search_text, req.candidate_pool)
    candidates = [c for c in candidates if c["id"] != original["id"]]

    # ---- Step 3: rerank, pick the SINGLE best replacement ----
    suggested: dict[str, Any] | None = None
    if candidates:
        ranked = rerank_pool(search_text, candidates, top_k=1)
        if ranked:
            suggested = ranked[0]

    if suggested is None:
        no_alt_msg = (
            f"No suitable replacement was found in the catalog for "
            f"{original.get('manufacturer_part_number')}."
        )
        try:
            save_turn(
                user_id, session_id, req.message,
                build_retrofit_content(
                    no_alt_msg, with_formatted_specs(original), None, [],
                ),
                title=title, type="retrofit",
            )
        except Exception as e:
            raise HTTPException(
                status_code=500,
                detail=f"Failed to save retrofit turn to database: {e}",
            )

        return RetrofitResponse(
            original_product=with_formatted_specs(original),
            suggested_product=None,
            spec_diff=[],
            answer=no_alt_msg,
            session_id=session_id,
            title=title,
            usage=TokenUsage(
                prompt_tokens=0, completion_tokens=0, total_tokens=0,
                context_window=CONTEXT_WINDOW, percent_used=0.0,
                tokens_remaining=CONTEXT_WINDOW, near_limit=False,
                suggest_new_chat=False,
            ),
        )

    # ---- Step 4: LLM produces structured JSON ----
    # LLM returns: cleaned specs for both products, per-spec similarity scores,
    # and the engineer's note. We then merge LLM similarity with embedding
    # similarity (computed in Python) into a single spec_diff list.
    original_for_diff = with_formatted_specs(original)
    suggested_for_diff = with_formatted_specs(suggested)

    user_prompt = build_retrofit_prompt(original_for_diff, suggested_for_diff)

    messages: list[dict[str, str]] = [
        {"role": "system", "content": RETROFIT_SYSTEM_PROMPT},
    ]
    messages.extend(history)
    messages.append({"role": "user", "content": user_prompt})

    llm_payload: dict[str, Any] = {
        "model": LLM_MODEL,
        "messages": messages,
        "temperature": 0.2,
    }
    response_format = _retrofit_response_format()
    if response_format is not None:
        llm_payload["response_format"] = response_format

    try:
        async with httpx.AsyncClient(timeout=120) as client:
            r = await client.post(
                f"{OLLAMA_URL}/chat/completions", json=llm_payload,
            )
            if r.status_code >= 400:
                # Surface the backend's actual error so we can see WHY it
                # rejected the request (e.g. context overflow, bad param).
                print(
                    f"LLM ERROR {r.status_code} body: {r.text[:1000]}"
                )
                raise HTTPException(
                    status_code=502,
                    detail=(
                        f"LLM call failed at {OLLAMA_URL} "
                        f"({r.status_code}): {r.text[:500]}"
                    ),
                )
            body = r.json()
            raw = body["choices"][0]["message"]["content"]
    except httpx.HTTPError as e:
        raise HTTPException(
            status_code=502,
            detail=f"LLM call failed at {OLLAMA_URL}: {e}",
        )

    llm_data = parse_llm_retrofit_json(raw)
    if not llm_data:
        # Surface the raw LLM output so we can diagnose parse failures.
        # (Truncated to keep the log readable.)
        print(
            f"WARN: LLM retrofit JSON did not parse. "
            f"LLM_JSON_MODE={LLM_JSON_MODE!r}, "
            f"raw[:800]={raw[:800]!r}"
        )

    # Apply LLM-formatted specs on top of the products (falls back to the
    # existing formatted specs if the LLM didn't return them or returned
    # an empty object).
    llm_orig_specs = llm_data.get("original_specifications_formatted")
    if isinstance(llm_orig_specs, dict) and llm_orig_specs:
        original_for_diff["specifications"] = llm_orig_specs
    llm_sugg_specs = llm_data.get("recommended_specifications_formatted")
    if isinstance(llm_sugg_specs, dict) and llm_sugg_specs:
        suggested_for_diff["specifications"] = llm_sugg_specs

    # Spec diff skeleton (key / original / alternative / status).
    # The Python-computed status acts as a fallback if the LLM omits a key.
    spec_diff = compute_spec_diff(original_for_diff, suggested_for_diff)

    # Merge LLM-predicted status + similarity into each spec_diff row.
    # LLM judgment takes precedence — Python's computed status is the
    # fallback when the LLM omits a key or returns invalid data. The
    # 'difference' field is ALWAYS Python-computed (numeric-only); we do
    # not accept an LLM-produced difference because the LLM tends to
    # over-narrate text/feature-list deltas which the user doesn't want.
    # Matching is case-insensitive on the spec key so 'Operating system'
    # and 'Operating System' map to the same row.
    raw_judgments = llm_data.get("llm_spec_judgments") or {}
    valid_statuses = {"same", "different", "missing", "new"}
    llm_judgments_by_norm: dict[str, dict[str, Any]] = {}
    if isinstance(raw_judgments, dict):
        for k, j in raw_judgments.items():
            if not isinstance(j, dict):
                continue
            norm_k = _normalize_spec_key(k)
            if not norm_k:
                continue
            entry: dict[str, Any] = {}
            status = j.get("status")
            if isinstance(status, str) and status in valid_statuses:
                entry["status"] = status
            try:
                sim = float(j.get("similarity"))
                entry["llm_similarity"] = max(0.0, min(1.0, sim))
            except (TypeError, ValueError):
                pass
            if entry:
                llm_judgments_by_norm[norm_k] = entry

    for entry in spec_diff:
        norm = _normalize_spec_key(entry["key"])
        judgment = llm_judgments_by_norm.get(norm, {})
        if "status" in judgment:
            entry["status"] = judgment["status"]  # LLM overrides Python
        entry["llm_similarity"] = judgment.get("llm_similarity")

    clean_answer = (llm_data.get("answer") or "").strip()
    answer = clean_answer

    try:
        save_turn(
            user_id, session_id, req.message,
            build_retrofit_content(
                clean_answer, original_for_diff, suggested_for_diff,
                spec_diff,
            ),
            title=title, type="retrofit",
        )
    except Exception as e:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to save retrofit turn to database: {e}",
        )

    usage = _build_usage(body.get("usage") or {})

    return RetrofitResponse(
        original_product=original_for_diff,
        suggested_product=suggested_for_diff,
        spec_diff=spec_diff,
        answer=answer,
        session_id=session_id,
        title=title,
        usage=usage,
    )
