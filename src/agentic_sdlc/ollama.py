"""Local Ollama adapter. Requests never leave the loopback interface."""

import json
import os
import re
from urllib.error import HTTPError, URLError
from urllib.request import ProxyHandler, Request, build_opener

from pydantic import ValidationError

from .provider import SYSTEM
from .state import DeliveryState
from .validation import ArchitectureOutput, CodeOutput, PlanOutput, ProviderError

BASE_URL = "http://127.0.0.1:11434"
DEFAULT_MODEL = "qwen2.5-coder:3b"


def _open_local(request, timeout):
    return build_opener(ProxyHandler({})).open(request, timeout=timeout)


def selected_model() -> str:
    model = os.environ.get("OLLAMA_MODEL", DEFAULT_MODEL).strip()
    if len(model) > 120 or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._:/-]*", model):
        raise ProviderError("Set OLLAMA_MODEL to the name of a local model.")
    return model


def local_models(opener=_open_local) -> set[str]:
    try:
        with opener(f"{BASE_URL}/api/tags", timeout=2) as response:
            data = json.load(response)
        return {item["name"] for item in data["models"]
                if isinstance(item, dict) and isinstance(item.get("name"), str)
                and not item.get("remote_host")}
    except (OSError, ValueError, KeyError, TypeError):
        return set()


def ollama_available() -> bool:
    try:
        return selected_model() in local_models()
    except ProviderError:
        return False


class OllamaProvider:
    def __init__(self, model: str, opener=_open_local):
        self.model, self.opener = model, opener

    @classmethod
    def from_environment(cls):
        model = selected_model()
        if model not in local_models():
            raise ProviderError(
                f"Local model {model} is unavailable. Start Ollama and run: ollama pull {model}"
            )
        return cls(model)

    def _request(self, instruction, context, contract):
        schema = contract.model_json_schema()
        payload = {
            "model": self.model,
            "messages": [
                {"role": "system", "content": SYSTEM + "\n" + instruction},
                {"role": "user", "content": json.dumps(context, ensure_ascii=False)
                 + "\nReturn only JSON matching this schema: " + json.dumps(schema)},
            ],
            "format": schema,
            "stream": False,
            "options": {"temperature": 0.2, "num_ctx": 8192, "num_predict": 4096},
        }
        request = Request(f"{BASE_URL}/api/chat", data=json.dumps(payload).encode("utf-8"),
                          headers={"Content-Type": "application/json"}, method="POST")
        try:
            with self.opener(request, timeout=300) as response:
                result = json.load(response)
            if result.get("done") is not True or result.get("done_reason") not in (None, "stop"):
                raise ProviderError("The local model stopped early. Try a smaller task.")
            content = result["message"]["content"]
            return contract.model_validate_json(content).model_dump()
        except ProviderError:
            raise
        except (ValidationError, ValueError, KeyError, TypeError):
            raise ProviderError("The local model returned an invalid result. Try a smaller task.") from None
        except HTTPError as error:
            if error.code == 404:
                raise ProviderError(f"Local model {self.model} is missing. Run: ollama pull {self.model}") from None
            raise ProviderError("Ollama rejected the request. Check that the local model is running.") from None
        except (URLError, OSError, TimeoutError):
            raise ProviderError("Cannot reach Ollama or the local model timed out. Check that Ollama is running.") from None

    def plan(self, state: DeliveryState) -> DeliveryState:
        return self._request("Create actionable requirements and an ordered implementation plan.",
                             {"task": state["task"]}, PlanOutput)

    def design(self, state: DeliveryState) -> DeliveryState:
        return self._request("Design the components, data flow, interfaces and security boundaries.",
                             {"task": state["task"], "plan": state["plan"]}, ArchitectureOutput)

    def implement(self, state: DeliveryState) -> DeliveryState:
        return self._request(
            "Generate a small runnable scaffold with at most three text files, implementation notes and a test "
            "plan. Include setup instructions in README.md. Never claim that code was executed or tested.",
            {"task": state["task"], "plan": state["plan"], "architecture": state["architecture"]},
            CodeOutput,
        )
