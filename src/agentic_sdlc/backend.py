"""Distinguish an absent LangGraph package from a broken installation."""

from importlib import import_module


def load_langgraph(importer=import_module):
    try:
        graph = importer("langgraph.graph")
        return graph.END, graph.START, graph.StateGraph
    except ModuleNotFoundError as error:
        if error.name == "langgraph":
            return None, None, None
        raise RuntimeError(
            "LangGraph is installed but cannot load a dependency. Repair the Python environment."
        ) from error
    except ImportError as error:
        raise RuntimeError(
            "LangGraph is installed but cannot load a dependency. Repair the Python environment."
        ) from error
