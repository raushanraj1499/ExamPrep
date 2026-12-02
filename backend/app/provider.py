import heapq
import itertools
import json
import threading
import time
from contextlib import contextmanager

import groq
from dotenv import dotenv_values
from pydantic import ValidationError

from . import config
from .errors import AppError

_condition = threading.Condition()
_tickets = []
_sequence = itertools.count()
_busy = False
_blocked_until = 0.0
state = {"last_error": None, "last_success": None, "requests": 0}


def key():
    # Read on demand so a user can add/rotate a key without rebuilding the frontend.
    return config.EXTERNAL_GROQ_KEY or dotenv_values(config.BACKEND / ".env").get("GROQ_API_KEY", "")


def configured():
    value = key()
    return bool(value and not value.startswith("your_"))


@contextmanager
def turn(priority):
    global _busy
    ticket = (priority, next(_sequence))
    with _condition:
        heapq.heappush(_tickets, ticket)
        try:
            while _busy or _tickets[0] != ticket:
                _condition.wait(timeout=1)
            heapq.heappop(_tickets)
            _busy = True
        except BaseException:
            _tickets.remove(ticket)
            heapq.heapify(_tickets)
            _condition.notify_all()
            raise
    try:
        yield
    finally:
        with _condition:
            _busy = False
            _condition.notify_all()


def retry_seconds(headers):
    try:
        return max(1, min(86400, int(float(headers.get("retry-after", "60")))))
    except (ValueError, TypeError):
        return 60


def generate(system, content, schema, background=False):
    global _blocked_until
    if not configured():
        raise AppError("provider_not_configured", "Add your Groq API key to backend/.env, then try again. Search works without a key.", 503)
    with turn(10 if background else 0):
        remaining = int(_blocked_until - time.time())
        if remaining > 0:
            raise AppError("rate_limited", "Groq's free quota is temporarily exhausted. Your search results remain available.", 429, remaining)
        client = groq.Groq(api_key=key(), timeout=config.GROQ_TIMEOUT, max_retries=0)
        try:
            for attempt in range(3):
                try:
                    kwargs = {}
                    if "gpt-oss" in config.GROQ_MODEL:
                        kwargs["reasoning_effort"] = "low"
                    response = client.chat.completions.create(
                        model=config.GROQ_MODEL,
                        messages=[{"role": "system", "content": system}, {"role": "user", "content": json.dumps(content, ensure_ascii=False)}],
                        response_format={"type": "json_schema", "json_schema": {"name": schema.__name__, "strict": True, "schema": schema.model_json_schema()}},
                        max_completion_tokens=config.MAX_COMPLETION,
                        temperature=0.1,
                        **kwargs,
                    )
                    state["requests"] += 1
                    if not response.choices or response.choices[0].finish_reason != "stop":
                        raise AppError("incomplete_generation", "The model could not finish a validated response. Try a narrower question or a smaller document.", 502)
                    try:
                        result = schema.model_validate_json(response.choices[0].message.content or "")
                    except (ValidationError, ValueError) as exc:
                        raise AppError("invalid_generation", "Groq returned an answer that could not be validated. Please retry.", 502) from exc
                    state.update(last_error=None, last_success=time.time())
                    return result
                except groq.RateLimitError as exc:
                    wait = retry_seconds(exc.response.headers)
                    _blocked_until = time.time() + wait
                    raise AppError("rate_limited", "Groq's free quota is temporarily exhausted. Try again after the cooldown; search is still available.", 429, wait) from exc
                except groq.AuthenticationError as exc:
                    raise AppError("invalid_api_key", "Groq rejected the API key. Update GROQ_API_KEY in backend/.env.", 401) from exc
                except (groq.PermissionDeniedError, groq.NotFoundError) as exc:
                    raise AppError("model_unavailable", "Your Groq account cannot access the configured model. Check GROQ_MODEL and your account's model permissions.", 503) from exc
                except groq.BadRequestError as exc:
                    raise AppError("provider_request_rejected", "Groq rejected the request. Check that the configured model supports strict structured outputs; try a shorter question.", 502) from exc
                except (groq.APIConnectionError, groq.APITimeoutError, groq.InternalServerError) as exc:
                    if attempt < 2:
                        time.sleep(2 ** attempt)
                        continue
                    raise AppError("provider_unavailable", "Groq is unreachable or timed out. Check your connection and retry. Local search is still available.", 503) from exc
                except groq.APIStatusError as exc:
                    raise AppError("provider_error", "Groq could not complete the request. Please retry later.", 502) from exc
        except AppError as exc:
            state["last_error"] = exc.code
            raise
        finally:
            client.close()

