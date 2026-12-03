"""Select LangGraph or an explicitly requested compatibility runner."""

import os
from importlib import import_module


def load_langgraph(importer=import_module, engine=None):
    engine = os.environ.get("AGENTIC_SDLC_ENGINE", "langgraph") if engine is None else engine
    if engine == "compatibility":
        return None, None, None
    if engine != "langgraph":
        raise RuntimeError("AGENTIC_SDLC_ENGINE must be langgraph or compatibility.")
    try:
        graph = importer("langgraph.graph")
        return graph.END, graph.START, graph.StateGraph
    except ModuleNotFoundError as error:
        if error.name == "langgraph":
            return None, None, None
        raise RuntimeError(
            "LangGraph is installed but cannot load a dependency. Repair the Python environment, "
            "or explicitly choose AGENTIC_SDLC_ENGINE=compatibility."
        ) from error
    except ImportError as error:
        raise RuntimeError(
            "LangGraph is installed but cannot load a dependency. Repair the Python environment, "
            "or explicitly choose AGENTIC_SDLC_ENGINE=compatibility."
        ) from error
