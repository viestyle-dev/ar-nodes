"""ar-nodes: browser parts that put a three.js root where a reference in the real world is.

The parts are JavaScript files in ``static/``; the engine serves them at
``/plugins/ar_nodes/static/``. The plugin has no nodes: ``register_nodes``
registers nothing, and is there because the engine loads (and serves the
``static/`` of) only plugins that have it.
"""

from pathlib import Path
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from nonoha_core.node_registry import NodeRegistry

STATIC_DIR = Path(__file__).parent / "static"


def register_nodes(registry: "NodeRegistry") -> None:
    """Register nothing: the plugin's parts run in the page, not in the graph."""
