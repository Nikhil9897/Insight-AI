import warnings
warnings.filterwarnings('ignore', category=FutureWarning)

import json
import re
import time
import logging
from typing import Optional, Any, Dict
from groq import Groq

from backend.config import settings

logger = logging.getLogger("insightai.llm")


def _clean_json_markdown(text: str) -> str:
    """
    Strips <think> blocks and markdown code fencing (e.g. ```json ... ```) from LLM output.
    """
    cleaned = re.sub(r"<think>.*?</think>", "", text, flags=re.DOTALL | re.IGNORECASE).strip()
    if cleaned.startswith("```json"):
        cleaned = cleaned[7:]
    elif cleaned.startswith("```"):
        cleaned = cleaned[3:]
    if cleaned.endswith("```"):
        cleaned = cleaned[:-3]
    return cleaned.strip()


def generate_groq_content(prompt: str) -> str:
    """
    Generates JSON content using Groq Python SDK with active high-speed models.
    """
    if not settings.GROQ_API_KEY:
        raise ValueError("GROQ_API_KEY environment variable is missing.")

    client = Groq(api_key=settings.GROQ_API_KEY, max_retries=0, timeout=20.0)
    models = ['qwen/qwen3.8-27b', 'openai/gpt-oss-20b']
    last_err = None

    for model in models:
        for attempt in range(2):
            try:
                response = client.chat.completions.create(
                    messages=[
                        {
                            "role": "system",
                            "content": "You are an ultra-fast, expert SQL Data Architect and Analytics Agent. Return ONLY valid JSON."
                        },
                        {
                            "role": "user",
                            "content": prompt
                        }
                    ],
                    model=model,
                    response_format={"type": "json_object"},
                    temperature=0.1,
                    max_tokens=2048,
                )
                content = response.choices[0].message.content
                if content:
                    return _clean_json_markdown(content)
            except Exception as err:
                last_err = err
                err_msg = str(err)
                if "429" in err_msg and attempt == 0:
                    time.sleep(0.5)
                    continue
                logger.debug(f"[Groq] Model {model} attempt {attempt} issue: {err_msg[:100]}")
                break

    raise last_err or RuntimeError("Groq API unavailable.")


def has_configured_llm() -> bool:
    """Returns True when the Groq LLM API key is configured."""
    return bool(settings.GROQ_API_KEY)


def generate_llm_content_with_fallback(prompt: str, provider: Optional[str] = None) -> str:
    """
    Groq Cloud LLM Manager.
    Callers fall back to the deterministic local rule engine if this raises.
    """
    if not settings.GROQ_API_KEY:
        raise RuntimeError("GROQ_API_KEY environment variable is missing.")

    try:
        logger.info("[LLM Manager] Invoking Groq cloud provider...")
        res = generate_groq_content(prompt)
        if res:
            return res
    except Exception as err:
        logger.warning(f"[Groq API] Groq call failed: {err}")
        raise RuntimeError(f"Groq LLM provider failed: {err}") from err

    raise RuntimeError("Groq LLM provider returned empty content.")
