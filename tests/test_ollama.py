import io
import json
from urllib.error import URLError

import pytest

from agentic_sdlc.graph import run_workflow
from agentic_sdlc.ollama import OllamaProvider, local_models, selected_model
from agentic_sdlc.validation import ProviderError


def reply(data):
    return io.BytesIO(json.dumps(data).encode())


def test_local_model_list_excludes_cloud_models():
    def opener(url, timeout):
        assert url == "http://127.0.0.1:11434/api/tags"
        return reply({"models": [
            {"name": "qwen2.5-coder:3b"},
            {"name": "remote:cloud", "remote_host": "https://ollama.com"},
        ]})

    assert local_models(opener) == {"qwen2.5-coder:3b"}


def test_local_workflow_uses_three_structured_requests():
    calls = []
    outputs = [
        {"plan": ["Build a small enquiry API"]},
        {"architecture": ["Use SQLite for enquiries"]},
        {"implementation_notes": ["Review the code"], "files": [
            {"path": "README.md", "content": "Run the app"},
        ], "test_plan": ["Test invalid enquiries"]},
    ]

    def opener(request, timeout):
        assert request.full_url == "http://127.0.0.1:11434/api/chat"
        assert timeout == 300
        assert request.get_header("Authorization") is None
        body = json.loads(request.data)
        assert body["model"] == "qwen2.5-coder:3b"
        assert body["stream"] is False
        assert body["format"]["type"] == "object"
        calls.append(body)
        return reply({"done": True, "done_reason": "stop", "message": {
            "content": json.dumps(outputs[len(calls) - 1]),
        }})

    result = run_workflow("Build an enquiry API", "ollama", OllamaProvider("qwen2.5-coder:3b", opener))
    assert len(calls) == 3
    assert "Build a small enquiry API" in calls[1]["messages"][1]["content"]
    assert "Use SQLite" in calls[2]["messages"][1]["content"]
    assert result["mode"] == "ollama"
    assert result["files"][0]["path"] == "README.md"


@pytest.mark.parametrize("data", [
    {"done": False, "message": {"content": '{"plan":["x"]}'}},
    {"done": True, "done_reason": "length", "message": {"content": '{"plan":["x"]}'}},
    {"done": True, "message": {"content": '{"plan":[]}'}},
])
def test_local_failures_are_not_success(data):
    with pytest.raises(ProviderError):
        OllamaProvider("qwen2.5-coder:3b", lambda _request, timeout: reply(data)).plan({"task": "test"})


def test_connection_errors_are_actionable_without_leaking_details():
    def blocked(_request, timeout):
        raise URLError("private local path")

    with pytest.raises(ProviderError, match="Cannot reach Ollama") as error:
        OllamaProvider("qwen2.5-coder:3b", blocked).plan({"task": "test"})
    assert "private local path" not in str(error.value)


def test_model_name_rejects_shell_metacharacters(monkeypatch):
    monkeypatch.setenv("OLLAMA_MODEL", "model; remove-files")
    with pytest.raises(ProviderError, match="OLLAMA_MODEL"):
        selected_model()
