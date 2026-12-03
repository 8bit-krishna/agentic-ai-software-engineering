import json
import os
import subprocess
import sys
from pathlib import Path
from runpy import run_path

import pytest

# Load the isolated resolver without importing the package's workflow entry point.
# This also tests the setup error on machines where LangGraph itself cannot load.
load_langgraph = run_path(str(Path(__file__).resolve().parents[1] /
                             "src/agentic_sdlc/backend.py"))["load_langgraph"]


def test_only_absent_langgraph_uses_compatibility():
    def absent(_name):
        raise ModuleNotFoundError("No module named 'langgraph'", name="langgraph")

    assert load_langgraph(absent, engine="langgraph") == (None, None, None)


@pytest.mark.parametrize("error", [
    ModuleNotFoundError("Missing dependency", name="uuid_utils"),
    ImportError("DLL load failed"),
])
def test_broken_installation_reports_setup_error(error):
    def broken(_name):
        raise error

    with pytest.raises(RuntimeError, match="Repair the Python environment"):
        load_langgraph(broken, engine="langgraph")


def test_installed_langgraph_is_used():
    class Graph:
        END = "end"
        START = "start"
        StateGraph = object()

    assert load_langgraph(lambda _name: Graph, engine="langgraph") == (Graph.END, Graph.START, Graph.StateGraph)


def test_explicit_compatibility_does_not_import_langgraph():
    def blocked(_name):
        raise AssertionError("LangGraph should not be imported")

    assert load_langgraph(blocked, engine="compatibility") == (None, None, None)


def test_unknown_engine_is_rejected():
    with pytest.raises(RuntimeError, match="must be langgraph or compatibility"):
        load_langgraph(engine="other")


def test_python_module_starts_in_compatibility_mode():
    env = {**os.environ, "AGENTIC_SDLC_ENGINE": "compatibility"}
    result = subprocess.run(
        [sys.executable, "-m", "agentic_sdlc.runner", "Build an enquiry API"],
        capture_output=True, text=True, check=True, env=env,
    )
    assert json.loads(result.stdout)["engine"] == "compatibility"
