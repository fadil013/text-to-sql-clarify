"""Groq provider (free tier, OpenAI-compatible REST API)."""
from __future__ import annotations

import json
import time

import httpx
from pydantic import ValidationError

from app.llm.json_mode import parse_structured, schema_instructions
from app.llm.provider import LLMError, LLMProvider, T
from app.llm.rate_limit import RateLimiter, estimate_tokens, retry_after_seconds, split_keys, TokenWindowLimiter

_URL = "https://api.groq.com/openai/v1/chat/completions"
_RETRY_STATUSES = {429, 503}
_MAX_SERVER_RETRIES = 4
_BACKOFF_SECONDS = 2.0
_TOKENS_PER_MIN = 7000  # free tier: 8,000 TPM on openai/gpt-oss-20b (read from x-ratelimit-limit-tokens)
_MIN_INTERVAL_S = 6.0  # this account's real limit is tighter than req/min docs suggested
# (observed 429s even at 2.2s spacing -- likely a tokens/min cap given our ~4-5k token prompts)


class GroqProvider(LLMProvider):
    name = "groq"

    def __init__(self, api_key: str, model: str, timeout: float = 30.0):
        self._keys = split_keys(api_key)
        if not self._keys:
            raise LLMError("GROQ_API_KEY is not set")
        self._ki = 0  # index of the key currently in use; rotates on 429
        self._model = model
        self._client = httpx.Client(timeout=timeout)
        self._limiter = RateLimiter(_MIN_INTERVAL_S / len(self._keys))
        self._tokens = [TokenWindowLimiter(_TOKENS_PER_MIN) for _ in self._keys]  # quota is per key

    def _call(self, system: str, user: str, temperature: float, *, json_mode: bool) -> str:
        body = {
            "model": self._model,
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
            "temperature": temperature,
        }
        if json_mode:
            body["response_format"] = {"type": "json_object"}
        resp = None
        cost = estimate_tokens(system, user)
        n = len(self._keys)
        for attempt in range(_MAX_SERVER_RETRIES * n + 1):
            self._limiter.wait()
            self._tokens[self._ki].wait(cost)
            resp = self._client.post(_URL, headers={"Authorization": f"Bearer {self._keys[self._ki]}"}, json=body)
            if resp.status_code not in _RETRY_STATUSES or attempt == _MAX_SERVER_RETRIES * n:
                break
            if resp.status_code == 429 and n > 1:
                self._ki = (self._ki + 1) % n  # this key is rate-limited: try the next one
                if (attempt + 1) % n:  # only back off once every key has been tried
                    continue
            # honor the server's own retry hint (a per-minute limit can't be outwaited in 2-8s)
            time.sleep(retry_after_seconds(resp, _BACKOFF_SECONDS * (2**attempt)))
        if resp.status_code != 200:
            raise LLMError(f"Groq HTTP {resp.status_code}: {resp.text[:300]}")
        data = resp.json()
        try:
            return data["choices"][0]["message"]["content"]
        except (KeyError, IndexError) as e:
            raise LLMError(f"Groq returned no text: {data}") from e

    def generate_structured(self, system: str, user: str, schema: type[T], *, temperature: float = 0.0) -> T:
        sys_prompt = f"{system}\n\n{schema_instructions(schema)}"
        last_err: Exception | None = None
        for attempt in range(2):
            prompt = user if attempt == 0 else f"{user}\n\nYour previous reply was invalid JSON: {last_err}\nFix it."
            raw = self._call(sys_prompt, prompt, temperature, json_mode=True)
            try:
                return parse_structured(raw, schema)
            except (json.JSONDecodeError, ValidationError) as e:
                last_err = e
        raise LLMError(f"Groq: invalid structured output after retry: {last_err}")

    def generate_text(self, system: str, user: str, *, temperature: float = 0.2) -> str:
        return self._call(system, user, temperature, json_mode=False)
