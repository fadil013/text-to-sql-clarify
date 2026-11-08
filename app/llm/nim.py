"""NVIDIA NIM provider (build.nvidia.com free API, OpenAI-compatible REST).

Findings from live testing that shape this file:
- Free-tier traffic is queued and slow models can take 60s+, so the timeout is generous and a
  timeout is retried like a 503.
- Several hosted models are *reasoning* models: `content` can be null while the token budget is
  spent on `reasoning_content`. `max_tokens` is therefore large, and a null/empty `content` is a
  clean LLMError (which the structured path retries once), never a crash.
- `response_format` support varies per model, so JSON is requested in the prompt and validated
  with Pydantic (same as every other provider) instead of relying on a server-side JSON mode.
- Limit is ~40 requests/min (unofficial); calls are paced a little under that.
"""
from __future__ import annotations

import json
import time

import httpx
from pydantic import ValidationError

from app.llm.json_mode import parse_structured, schema_instructions
from app.llm.provider import LLMError, LLMProvider, T
from app.llm.rate_limit import RateLimiter, retry_after_seconds, split_keys

_URL = "https://integrate.api.nvidia.com/v1/chat/completions"
_RETRY_STATUSES = {429, 502, 503, 504}
_MAX_RETRIES = 3
_BACKOFF_SECONDS = 3.0
_MIN_INTERVAL_S = 1.8      # ~33 req/min, under the ~40/min free-tier cap
_MAX_TOKENS = 4096         # room for hidden reasoning + the answer
_TIMEOUT_S = 120.0


class NimProvider(LLMProvider):
    name = "nim"

    def __init__(self, api_key: str, model: str, timeout: float = _TIMEOUT_S,
                 client: httpx.Client | None = None, sleep=time.sleep):
        self._keys = split_keys(api_key)
        if not self._keys:
            raise LLMError("NIM_API_KEY is not set")
        self._ki = 0
        self._model = model
        self._client = client or httpx.Client(timeout=timeout)
        self._limiter = RateLimiter(_MIN_INTERVAL_S / len(self._keys))
        self._sleep = sleep

    def _call(self, system: str, user: str, temperature: float) -> str:
        body = {
            "model": self._model,
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
            "temperature": temperature,
            "max_tokens": _MAX_TOKENS,
        }
        n = len(self._keys)
        resp = None
        for attempt in range(_MAX_RETRIES * n + 1):
            self._limiter.wait()
            try:
                resp = self._client.post(_URL, headers={"Authorization": f"Bearer {self._keys[self._ki]}"},
                                         json=body)
            except httpx.TimeoutException as e:
                if attempt == _MAX_RETRIES * n:
                    raise LLMError(f"NIM timed out ({self._model}); free-tier models can be overloaded") from e
                self._sleep(_BACKOFF_SECONDS)
                continue
            except httpx.TransportError as e:
                raise LLMError(f"NIM connection error: {e}") from e
            if resp.status_code not in _RETRY_STATUSES or attempt == _MAX_RETRIES * n:
                break
            if resp.status_code == 429 and n > 1:
                self._ki = (self._ki + 1) % n
                if (attempt + 1) % n:
                    continue
            self._sleep(retry_after_seconds(resp, _BACKOFF_SECONDS * (2 ** (attempt // n))))
        if resp.status_code != 200:
            raise LLMError(f"NIM HTTP {resp.status_code}: {resp.text[:300]}")
        try:
            content = resp.json()["choices"][0]["message"].get("content")
        except (KeyError, IndexError, ValueError) as e:
            raise LLMError(f"NIM returned no text: {resp.text[:300]}") from e
        if not content or not content.strip():
            raise LLMError("NIM returned empty content (reasoning budget exhausted?)")
        return content

    def generate_structured(self, system: str, user: str, schema: type[T], *, temperature: float = 0.0) -> T:
        sys_prompt = f"{system}\n\n{schema_instructions(schema)}"
        last_err: Exception | None = None
        for attempt in range(2):
            prompt = user if attempt == 0 else f"{user}\n\nYour previous reply was invalid: {last_err}\nFix it."
            try:
                raw = self._call(sys_prompt, prompt, temperature)
                return parse_structured(raw, schema)
            except (json.JSONDecodeError, ValidationError, LLMError) as e:
                if isinstance(e, LLMError) and "HTTP" in str(e):
                    raise  # a real transport/HTTP failure is not fixed by re-prompting
                last_err = e
        raise LLMError(f"NIM: invalid structured output after retry: {last_err}")

    def generate_text(self, system: str, user: str, *, temperature: float = 0.2) -> str:
        return self._call(system, user, temperature)
