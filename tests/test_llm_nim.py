"""NIM provider request/response handling via httpx's mock transport (no network, no key)."""
import json

import httpx
import pytest

from app.llm.nim import NimProvider
from app.llm.provider import LLMError
from app.schemas import SQLGeneration

GOOD = '{"sql": "SELECT 1", "tables_used": [], "assumptions": ["a"]}'


def provider(handler, key="k1", **kw):
    return NimProvider(key, "nvidia/test-model", client=httpx.Client(transport=httpx.MockTransport(handler)),
                       sleep=lambda s: None, **kw)


def reply(content):
    return httpx.Response(200, json={"choices": [{"message": {"role": "assistant", "content": content}}]})


def test_request_shape_auth_and_parse():
    seen = {}

    def handler(request):
        seen["auth"] = request.headers["authorization"]
        seen.update(json.loads(request.content))
        return reply(GOOD)

    out = provider(handler).generate_structured("sys", "user", SQLGeneration)
    assert out.sql == "SELECT 1"
    assert seen["auth"] == "Bearer k1"
    assert seen["model"] == "nvidia/test-model" and seen["temperature"] == 0.0
    assert seen["max_tokens"] >= 2048                    # reasoning models burn budget before answering
    assert "response_format" not in seen                 # support varies per model; Pydantic validates instead
    assert "JSON" in seen["messages"][0]["content"]


def test_fenced_json_is_accepted():
    assert provider(lambda r: reply(f"```json\n{GOOD}\n```")).generate_structured("s", "u", SQLGeneration).sql == "SELECT 1"


def test_null_content_from_reasoning_model_is_retried_then_clean_error():
    calls = []

    def handler(request):
        calls.append(1)
        return httpx.Response(200, json={"choices": [{"message": {"content": None, "reasoning_content": "hmm"}}]})

    with pytest.raises(LLMError, match="invalid structured output"):
        provider(handler).generate_structured("s", "u", SQLGeneration)
    assert len(calls) == 2


def test_invalid_json_retried_once_and_second_try_can_succeed():
    replies = iter(["not json", GOOD])
    assert provider(lambda r: reply(next(replies))).generate_structured("s", "u", SQLGeneration).sql == "SELECT 1"


def test_503_retried_then_succeeds_and_hard_http_error_is_not_reprompted():
    codes = iter([503, 503, 200])
    out = provider(lambda r: reply("hi") if (c := next(codes)) == 200 else httpx.Response(c, text="busy")).generate_text("s", "u")
    assert out == "hi"

    calls = []

    def handler(request):
        calls.append(1)
        return httpx.Response(404, text="Not found for account")

    with pytest.raises(LLMError, match="HTTP 404"):
        provider(handler).generate_structured("s", "u", SQLGeneration)
    assert len(calls) == 1  # re-prompting cannot fix a 404


def test_timeout_is_retried_then_reported():
    def handler(request):
        raise httpx.ReadTimeout("slow")

    with pytest.raises(LLMError, match="timed out"):
        provider(handler).generate_text("s", "u")


def test_429_rotates_to_the_next_key():
    used = []

    def handler(request):
        used.append(request.headers["authorization"])
        return httpx.Response(429, text="slow down") if len(used) == 1 else reply("ok")

    assert provider(handler, key="a, b").generate_text("s", "u") == "ok"
    assert used == ["Bearer a", "Bearer b"]


def test_missing_key_fails_fast():
    with pytest.raises(LLMError, match="NIM_API_KEY"):
        NimProvider("", "m")
