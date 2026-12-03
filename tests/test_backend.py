import pytest
from pathlib import Path
from runpy import run_path

# Load the isolated resolver without importing the package's workflow entry point.
# This also tests the setup error on machines where LangGraph itself cannot load.
load_langgraph = run_path(str(Path(__file__).resolve().parents[1] /
                             "src/agentic_sdlc/backend.py"))["load_langgraph"]


def test_only_absent_langgraph_uses_compatibility():
    def absent(_name):
        raise ModuleNotFoundError("No module named 'langgraph'", name="langgraph")

    assert load_langgraph(absent) == (None, None, None)


@pytest.mark.parametrize("error", [
    ModuleNotFoundError("Missing dependency", name="uuid_utils"),
    ImportError("DLL load failed"),
])
def test_broken_installation_reports_setup_error(error):
    def broken(_name):
        raise error

    with pytest.raises(RuntimeError, match="Repair the Python environment"):
        load_langgraph(broken)


def test_installed_langgraph_is_used():
    class Graph:
        END = "end"
        START = "start"
        StateGraph = object()

    assert load_langgraph(lambda _name: Graph) == (Graph.END, Graph.START, Graph.StateGraph)
